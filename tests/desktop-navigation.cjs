// Canvas navigation shared by the tileset, shape, background and overlay
// editors, the application menu's commands, and the fixes that came with them.
// Run with `npm run test:desktop:navigation`.
const assert = require('node:assert/strict');
const { suite } = require('./harness/electron.cjs');

const saves = [];
let opens = 0;

suite(
  'navigation',
  {
    handlers: {
      'project:open': () => {
        opens++;
        return null;
      },
      'project:save': (_event, _project, saveAs) => {
        saves.push(saveAs);
        return 'navigation.cstudio';
      },
    },
    input: { round: true, settle: { key: 40, command: 60, wheel: 120 } },
  },
  async ({ window, run, key, wheel, command, wait }) => {
    await run(
      `window.__wheel=[];addEventListener('wheel',e=>__wheel.push({deltaY:e.deltaY,ctrl:e.ctrlKey}),true);`,
    );

    // A tile bank for the shape and grid editors below.
    await run(`showView('banks');$('tbNew').click();`);

    // File menu commands save and open the project.
    await command('save');
    await command('saveAs');
    await command('open');
    assert.deepEqual({ saves, opens }, { saves: [false, true], opens: 1 });

    // Shapes: the wheel pans the camera; Ctrl+wheel zooms.
    await run(`showView('shapes');$('scNew').click();`);
    await wait(80);
    const shapeCanvas = await run(
      `const r=$('scCanvas').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};`,
    );
    // The first opaque row from the top: the shape canvas's top edge. Around
    // the art the canvas is clear, showing the stage, but for its drop shadow.
    const artTop = `const c=$('scCanvas'),d=c.getContext('2d').getImageData(Math.floor(c.width/2),0,1,c.height).data;for(let y=0;y<c.height;y++)if(d[y*4+3]===255)return y;return -1;`;
    const shapeZoom = await run(`return $('scZoomLabel').textContent;`),
      topBefore = await run(artTop);
    // Scrolls up, moving the art down, so its top edge stays on screen.
    await wheel(shapeCanvas, 120);
    const panned = await run(`return __wheel.at(-1).deltaY;`),
      topAfter = await run(artTop);
    assert.ok(
      Math.abs(topAfter - (topBefore - panned)) <= 2,
      `the wheel must pan the shape canvas (${topBefore} → ${topAfter}, delta ${panned})`,
    );
    assert.equal(
      await run(`return $('scZoomLabel').textContent;`),
      shapeZoom,
      'a plain wheel must not zoom shapes',
    );
    await wheel(shapeCanvas, 120, ['control']);
    assert.notEqual(
      await run(`return $('scZoomLabel').textContent;`),
      shapeZoom,
      'Ctrl+wheel must zoom shapes',
    );

    // Backgrounds open fitted and centered; the tool shortcuts the tooltips name work.
    await run(`showView('backgrounds');$('bgNewAction').click();`);
    await wait(80);
    const fitted =
      await run(`const s=$('bgStage'),w=s.clientWidth-48,h=s.clientHeight-48,fit=[.25,.5,1,2,3,4,6,8,12,16,24,32].findLast(z=>320*z<=w&&200*z<=h);
   const c=$('bgCanvasWrap').getBoundingClientRect(),r=s.getBoundingClientRect();return {label:$('bgZoomLabel').textContent,expected:fit+'×',centered:Math.abs((c.left-r.left)-(r.right-c.right))<2};`);
    assert.equal(fitted.label, fitted.expected, 'a new background must open fitted');
    assert.ok(fitted.centered, 'the background canvas must be centered');
    for (const [code, tool] of [
      ['R', 'bgRectangleTool'],
      ['G', 'bgFillTool'],
      ['E', 'bgEraserTool'],
      ['I', 'bgPickerTool'],
      ['S', 'bgSelectTool'],
      ['H', 'bgPanTool'],
      ['B', 'bgPencilTool'],
    ]) {
      await key(code);
      assert.ok(
        await run(`return $('${tool}').classList.contains('on');`),
        `${code} must select ${tool}`,
      );
    }
    await run(`$('bgWidth').value=200;$('bgHeight').value=150;$('bgResize').click();`);
    const bgStage = await run(
      `const r=$('bgStage').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};`,
    );
    const bgZoom = await run(`return $('bgZoomLabel').textContent;`);
    await wheel(bgStage, -240);
    assert.ok(
      await run(`return $('bgStage').scrollTop>0;`),
      'a plain wheel must scroll the background',
    );
    assert.equal(await run(`return $('bgZoomLabel').textContent;`), bgZoom);
    // As on the tileset canvas, start a new wheel sequence so the Ctrl+wheel
    // is not grouped into the scroll above.
    await wait(1000);
    await wheel(bgStage, 120, ['control']);
    assert.notEqual(
      await run(`return $('bgZoomLabel').textContent;`),
      bgZoom,
      'Ctrl+wheel must zoom the background',
    );
    // The View menu's zoom commands drive the current canvas.
    await command('zoomActual');
    assert.equal(await run(`return $('bgZoomLabel').textContent;`), '1×');
    await command('zoomIn');
    assert.equal(await run(`return $('bgZoomLabel').textContent;`), '2×');
    await command('zoomOut');
    assert.equal(await run(`return $('bgZoomLabel').textContent;`), '1×');
    await command('zoomFit');
    const refit =
      await run(`const s=$('bgStage'),w=s.clientWidth-48,h=s.clientHeight-48,fit=[.25,.5,1,2,3,4,6,8,12,16,24,32].findLast(z=>1600*z<=w&&1200*z<=h)??.25;
   return {label:$('bgZoomLabel').textContent,expected:fit+'×'};`);
    assert.equal(refit.label, refit.expected, 'Fit must fit the background');

    // Overlays open fitted too, and take the same tool letters.
    await run(`showView('overlays');$('ovNewAction').click();`);
    await wait(80);
    const overlayFit = await run(
      `const s=$('ovStage'),w=s.clientWidth-48,h=s.clientHeight-48,fit=[.25,.5,1,2,3,4,6,8,12,16,24,32].findLast(z=>320*z<=w&&200*z<=h);return {label:$('ovZoomLabel').textContent,expected:fit+'×'};`,
    );
    assert.equal(overlayFit.label, overlayFit.expected, 'a new overlay must open fitted');
    for (const [code, tool] of [
      ['G', 'ovFillTool'],
      ['H', 'ovPanTool'],
      ['B', 'ovPencilTool'],
    ]) {
      await key(code);
      assert.ok(
        await run(`return $('${tool}').classList.contains('on');`),
        `${code} must select ${tool}`,
      );
    }
    await command('zoomActual');
    assert.equal(await run(`return $('ovZoomLabel').textContent;`), '1×');

    // A real touchpad pinch, through Chromium's own pinch-to-wheel conversion:
    // every event carries a whole wheel tick, so it must follow the fingers'
    // scale rather than step once per event. A small pinch holds still.
    for (let i = 0; i < 3; i++) await command('zoomIn');
    const center = await run(
      `const r=$('ovStage').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};`,
    );
    window.webContents.debugger.attach('1.3');
    const pinch = async (scaleFactor) => {
      await window.webContents.debugger.sendCommand('Input.synthesizePinchGesture', {
        ...center,
        scaleFactor,
        gestureSourceType: 'mouse',
      });
      await wait(200);
      return run(`return $('ovZoomLabel').textContent;`);
    };
    assert.equal(await run(`return $('ovZoomLabel').textContent;`), '4×');
    assert.equal(await pinch(1.5), '6×', 'pinching out by half must zoom 4× to 6×, one step');
    assert.equal(await pinch(1.1), '6×', 'a small pinch must not change the step');
    assert.equal(await pinch(0.5), '3×', 'pinching in by half must zoom 6× to 3×');
    window.webContents.debugger.detach();
  },
);
