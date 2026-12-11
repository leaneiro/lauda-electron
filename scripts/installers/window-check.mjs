import { writeFile } from "node:fs/promises";

const [port, screenshotPath] = process.argv.slice(2);
const TIMEOUT_MS = 180_000;
const POLL_MS = 500;
const SETTLE_MS = 1000;
const SETTLE_TRIES = 10;
const DEVTOOLS_SCHEME = "devtools://";
const RENDERED = "document.readyState === 'complete' && document.body.innerText.trim().length > 0";

const deadline = Date.now() + TIMEOUT_MS;
const pause = () => new Promise((resolve) => setTimeout(resolve, POLL_MS));

async function debugTargets() {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => null);
  return response?.ok ? response.json() : [];
}

async function appWindow() {
  while (Date.now() < deadline) {
    const targets = await debugTargets();
    const page = targets.find((target) => target.type === "page" && !target.url.startsWith(DEVTOOLS_SCHEME));
    if (page) return page;
    await pause();
  }
  throw new Error("no app window appeared");
}

function devtools(url) {
  const socket = new WebSocket(url);
  const replies = new Map();
  let lastId = 0;
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    replies.get(message.id)?.(message);
    replies.delete(message.id);
  });
  const opened = new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  async function send(method, params = {}) {
    await opened;
    lastId += 1;
    const id = lastId;
    return new Promise((resolve) => {
      replies.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return { send, close: () => socket.close() };
}

async function waitForRender(send) {
  while (Date.now() < deadline) {
    const { result } = await send("Runtime.evaluate", { expression: RENDERED, returnByValue: true });
    if (result?.result?.value === true) return;
    await pause();
  }
  throw new Error("the window never showed any text");
}

async function screenshot(send) {
  const { result } = await send("Page.captureScreenshot", { format: "png" });
  return result.data;
}

async function settledScreenshot(send) {
  let previous = await screenshot(send);
  for (let attempt = 0; attempt < SETTLE_TRIES; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    const current = await screenshot(send);
    if (current === previous) return current;
    previous = current;
  }
  return previous;
}

const page = await appWindow();
const { send, close } = devtools(page.webSocketDebuggerUrl);
await waitForRender(send);
await writeFile(screenshotPath, Buffer.from(await settledScreenshot(send), "base64"));
close();
console.log(`rendered "${page.title}" from ${page.url}`);
