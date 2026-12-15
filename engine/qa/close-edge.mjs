// Some macOS headless Edge runs leave Playwright awaiting the transport
// after the browser has already disconnected. Keep assertion failures fatal.
export async function closeEdge(browser, ok) {
  const exit=()=>process.exit(ok ? 0 : 1);
  browser.once('disconnected',()=>setTimeout(exit,700).unref());
  // A live browser after ten seconds is a teardown failure.
  const timeout=setTimeout(()=>process.exit(browser.isConnected() || !ok ? 1 : 0),10000);
  timeout.unref();
  await browser.close();
  clearTimeout(timeout);
}
