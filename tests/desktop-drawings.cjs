// The Drawings editor's Tiles panel: choosing a tile bank, and frames in
// blocks of tiles, with the first tile Studio picks past the bank's other
// blocks and one the developer types. Run with `npm run test:desktop:drawings`.
const assert = require('node:assert/strict');
const { suite } = require('./harness/electron.cjs');

suite('drawings', {}, async ({ run, click }) => {
  const change = (id, value) =>
    run(
      `const e=$('${id}');${typeof value === 'boolean' ? `e.checked=${value}` : `e.value='${value}'`};e.dispatchEvent(new Event('change'));`,
    );
  await run(`showView('drawings');$('dwNew').click();`);
  assert.equal(
    await run(`return $('dwBlockOn').disabled;`),
    true,
    'a drawing packed nowhere has no blocks to put its frames in',
  );
  await change('dwTileset', '+new');
  assert.equal(await run(`return $('dwBlockOn').disabled;`), false);
  assert.equal(await run(`return $('dwBlockBody').hidden;`), true);

  // Frames in blocks: the first from tile 1, in a run of its cells.
  await run(`drawings[0].frames[0].pixels[0]=1;`);
  await change('dwBlockOn', true);
  assert.equal(await run(`return drawings[0].tileBlock;`), 1);
  assert.equal(await run(`return $('dwBlockBody').hidden;`), false);
  assert.match(
    await run(`return $('dwBankNote').textContent;`),
    /This one's frames are tiles 1 to 6, 6 a frame\./,
  );
  await change('dwBlockFrom', '10');
  assert.equal(await run(`return drawings[0].tileBlock;`), 10);
  assert.equal(
    await run(
      `const r=packResults.get(drawings[0].tileset);return r.placements[drawings[0].id][0][0].tile;`,
    ),
    10,
  );

  // A second drawing in the bank starts past the first's block.
  await run(`$('dwNew').click();`);
  await change('dwTileset', await run(`return drawings[0].tileset;`));
  await change('dwBlockOn', true);
  assert.equal(await run(`return drawings[1].tileBlock;`), 16);

  // Overlapping blocks are refused, and say why.
  await change('dwBlockFrom', '12');
  assert.match(await run(`return $('dwBankNote').textContent;`), /overlap/);
  await change('dwBlockOn', false);
  assert.equal(await run(`return drawings[1].tileBlock;`), undefined);

  // The Shapes editor lists the drawings packed into the shape's tileset;
  // picking one places its tiles as drawn, each in the bank it was drawn in.
  await run(`
   $('dwNew').click();
   const d=drawings.at(-1);
   d.name='badge';d.width=16;d.height=8;d.frames=[{pixels:Array(128).fill(0)}];
   for(let y=0;y<8;y++)for(let x=0;x<8;x++){
    d.frames[0].pixels[y*16+x]=2*8+1;
    d.frames[0].pixels[y*16+8+x]=5*8+1+((x+y)%7);
   }`);
  await change('dwTileset', '+new');
  await run(
    `showView('shapes');$('scNew').click();shapes.at(-1).tilesetId=drawings.at(-1).tileset;renderAnimations();`,
  );
  assert.deepEqual(await run(`return [...$('scDrawingList').children].map((r)=>r.textContent);`), [
    'badge',
  ]);
  await run(`$('scDrawingList').children[0].click();`);
  assert.equal(
    await run(`return $('scPlace').classList.contains('on');`),
    true,
    'picking a drawing must switch to Place tiles',
  );
  await click(
    await run(`const c=$('scCanvas'),r=c.getBoundingClientRect(),s=shapes.at(-1);
     const z=parseFloat($('scZoomLabel').textContent),w=s.canvasPixelWidth??32,h=s.canvasPixelHeight??32;
     return {x:r.left+c.clientWidth/2+(2-w/2)*z,y:r.top+c.clientHeight/2+(2-h/2)*z};`),
  );
  const placed = await run(
    `const t=packResults.get(drawings.at(-1).tileset).placements[drawings.at(-1).id][0].map((c)=>c.tile);
     return {tiles:t,sprites:shapes.at(-1).sprites.map((p)=>[p.tile,p.x,p.y,p.paletteBank])};`,
  );
  assert.equal(placed.sprites.length, 2, 'placing a drawing adds a sprite per inked cell');
  const [a, b] = placed.sprites;
  assert.deepEqual(
    [a[0], b[0], a[3], b[3], b[1] - a[1], b[2] - a[2]],
    [placed.tiles[0], placed.tiles[1], 2, 5, 8, 0],
    'the sprites are the frame packed tiles, as drawn, in their banks',
  );
});
