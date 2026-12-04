const assert = require("node:assert/strict");
const { nativeImage } = require("electron");

// Deliberately independent of keyboard focus, dialogs and downloads.
module.exports = async function screenshots(host, window, base) {
  const bounds = { x: 400, y: 100, width: 600, height: 600 };
  host.layout("capture", bounds);
  await host.execute("capture", "browser_navigate", { action: "navigate", url: base });
  const selected = () => window.contentView.children.find((view) => view.webContents !== window.webContents);
  let frame = 0;
  const capture = async (phase) => {
    const view = selected();
    const shade = 32 + frame++ * 48;
    await view.webContents.executeJavaScript(`(() => {
      let marker = document.getElementById('capture-marker');
      if (!marker) { marker = document.createElement('div'); marker.id = 'capture-marker'; document.body.append(marker); }
      Object.assign(marker.style, { position: 'fixed', inset: '0', zIndex: '2147483647', background: 'rgb(${shade}, ${shade}, ${shade})' });
    })()`);
    // DOM mutation completion precedes painting; wait for the marker to reach a frame.
    await view.webContents.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    console.log("Browser screenshot phase:", JSON.stringify({ phase, platform: process.platform, visible: view.getVisible(), bounds: view.getBounds(), windowVisible: window.isVisible(), minimized: window.isMinimized(), documentVisibility: await view.webContents.executeJavaScript("document.visibilityState") }));
    const started = Date.now();
    const image = await host.execute("capture", "browser_screenshot", {});
    assert.match(image.dataUrl, /^data:image\/png;base64,/);
    assert.ok(image.width > 0 && image.height > 0, phase);
    const png = Buffer.from(image.dataUrl.split(",")[1], "base64");
    assert.equal(image.width, png.readUInt32BE(16));
    assert.equal(image.height, png.readUInt32BE(20));
    const pixel = nativeImage.createFromDataURL(image.dataUrl).crop({ x: 10, y: 10, width: 1, height: 1 }).toBitmap();
    assert.deepEqual([...pixel.subarray(0, 3)], [shade, shade, shade], `${phase}: screenshot contains the current frame, not an old or blank surface`);
    console.log(`Browser screenshot completed: ${phase} (${Date.now() - started}ms)`);
  };
  await capture("foreground");
  host.layout("other", bounds);
  assert.equal(selected().getVisible(), false);
  await capture("background after conversation switch");
  host.layout("capture", null);
  await capture("hidden under modal mask");
  host.layout("capture", bounds);
  await capture("foreground restored");
  host.layout(null, null);
  await host.execute("never-presented", "browser_navigate", { action: "navigate", url: base });
  await assert.rejects(host.execute("never-presented", "browser_screenshot", {}), /browser_page_not_presented/);
};
