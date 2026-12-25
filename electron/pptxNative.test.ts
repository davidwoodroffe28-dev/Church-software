import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { parsePptxNative } from './pptxNative';

// Builds a minimal but structurally real .pptx (a zip of OOXML parts) covering the shapes
// pptxNative.ts actually reads: a background color, a full-bleed background image, a positioned
// text box with explicit run formatting, and a second slide with NO <a:xfrm>/placeholder type, to
// exercise the DEFAULT_PLACEHOLDER_BOX/default-font-size fallbacks. Attribute order in <p:sldId>
// (id="..." before r:id="...") is deliberate: fast-xml-parser's removeNSPrefix collapses both to
// the same "id" key, and the code (see its own comment in pptxNative.ts) depends on r:id winning
// that collision the same way real PowerPoint output orders them.
async function buildTestPptx(): Promise<Buffer> {
  const zip = new JSZip();

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
      <p:sldIdLst>
        <p:sldId id="256" r:id="rId2"/>
        <p:sldId id="257" r:id="rId3"/>
      </p:sldIdLst>
      <p:sldSz cx="12192000" cy="6858000"/>
    </p:presentation>`
  );

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
      <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
    </Relationships>`
  );

  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
      <p:cSld>
        <p:bg><p:bgPr><a:solidFill><a:srgbClr val="112233"/></a:solidFill></p:bgPr></p:bg>
        <p:spTree>
          <p:pic>
            <p:blipFill><a:blip r:embed="rId1"/></p:blipFill>
            <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="6858000"/></a:xfrm></p:spPr>
          </p:pic>
          <p:sp>
            <p:nvSpPr><p:nvPr/></p:nvSpPr>
            <p:spPr><a:xfrm><a:off x="609600" y="274320"/><a:ext cx="10972800" cy="1371600"/></a:xfrm></p:spPr>
            <p:txBody>
              <a:p>
                <a:pPr algn="ctr"/>
                <a:r><a:rPr sz="4400" b="1"><a:solidFill><a:srgbClr val="ffffff"/></a:solidFill></a:rPr><a:t>Hello World</a:t></a:r>
              </a:p>
            </p:txBody>
          </p:sp>
        </p:spTree>
      </p:cSld>
    </p:sld>`
  );

  zip.file(
    'ppt/slides/_rels/slide1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
    </Relationships>`
  );

  zip.file('ppt/media/image1.png', Buffer.from('fake-png-bytes'));

  // No xfrm, no placeholder type — exercises the DEFAULT_PLACEHOLDER_BOX.body and default
  // font-size (4.5%) fallbacks used for real-world slides whose layout is inherited rather than
  // set directly on the shape.
  zip.file(
    'ppt/slides/slide2.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
      <p:cSld>
        <p:spTree>
          <p:sp>
            <p:nvSpPr><p:nvPr/></p:nvSpPr>
            <p:spPr/>
            <p:txBody><a:p><a:r><a:t>Second slide text</a:t></a:r></a:p></p:txBody>
          </p:sp>
        </p:spTree>
      </p:cSld>
    </p:sld>`
  );

  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('parsePptxNative', () => {
  it('parses slide count/order, background color+image, and positioned/formatted text', async () => {
    const { slides } = await parsePptxNative(await buildTestPptx());
    expect(slides).toHaveLength(2);

    const [slide1, slide2] = slides;

    expect(slide1.backgroundColor).toBe('#112233');
    expect(slide1.backgroundImage).toMatch(/^data:image\/png;base64,/);
    expect(Buffer.from(slide1.backgroundImage!.split(',')[1], 'base64').toString()).toBe('fake-png-bytes');

    expect(slide1.textBoxes).toHaveLength(1);
    const box = slide1.textBoxes[0];
    // 609600/12192000, 274320/6858000, 10972800/12192000, 1371600/6858000 — all exact percentages.
    expect(box.xPct).toBeCloseTo(5, 5);
    expect(box.yPct).toBeCloseTo(4, 5);
    expect(box.wPct).toBeCloseTo(90, 5);
    expect(box.hPct).toBeCloseTo(20, 5);
    expect(box.align).toBe('center');

    const run = box.paragraphs[0].runs[0];
    expect(run.text).toBe('Hello World');
    expect(run.bold).toBe(true);
    expect(run.color).toBe('#ffffff');
    // sz="4400" -> 44pt -> (44 * (914400/72) EMU) / slide height EMU * 100
    expect(run.fontSizePct).toBeCloseTo(8.15, 1);

    // Slide 2 has neither an <a:xfrm> nor a placeholder type -> falls back to
    // DEFAULT_PLACEHOLDER_BOX.body and the generic (non-title) default font size.
    expect(slide2.backgroundColor).toBeUndefined();
    expect(slide2.backgroundImage).toBeUndefined();
    const box2 = slide2.textBoxes[0];
    expect(box2.xPct).toBeCloseTo(10, 5);
    expect(box2.yPct).toBeCloseTo(25, 5);
    expect(box2.wPct).toBeCloseTo(80, 5);
    expect(box2.hPct).toBeCloseTo(65, 5);
    expect(box2.paragraphs[0].runs[0].fontSizePct).toBe(4.5);
  });

  it('skips a shape with an empty text body entirely, rather than emitting a blank box', async () => {
    const zip = new JSZip();
    zip.file(
      'ppt/presentation.xml',
      `<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst>
        <p:sldSz cx="12192000" cy="6858000"/>
      </p:presentation>`
    );
    zip.file(
      'ppt/_rels/presentation.xml.rels',
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
      </Relationships>`
    );
    zip.file(
      'ppt/slides/slide1.xml',
      `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:p><a:r><a:t>   </a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld>
      </p:sld>`
    );
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    const { slides } = await parsePptxNative(buffer);
    expect(slides[0].textBoxes).toEqual([]);
  });
});
