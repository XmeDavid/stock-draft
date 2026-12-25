// @vitest-environment jsdom
import { act, createElement, type ComponentType } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.edge";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminLogin from "@/app/admin/login/page";
import Login from "@/app/login/page";
import Register from "@/app/register/page";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

let root: Root | undefined;
let answer: Response | Promise<Response>;
let sent: [string, unknown][];
beforeEach(() => {
  push.mockReset();
  sent = [];
  answer = Response.json({});
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { sent.push([url, JSON.parse(init.body as string)]); return answer; });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const type = (placeholder: string, value: string) => { document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!.value = value; };
const send = () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

/** Shows the server's HTML and runs its inline scripts, as a browser does before the page's own code arrives. */
async function showUnready(Page: ComponentType) {
  document.body.innerHTML = await new Response(await renderToReadableStream(createElement(Page))).text();
  for (const script of document.querySelectorAll("script")) { new Function(script.textContent!)(); script.remove(); }
}
const ready = (Page: ComponentType) => act(async () => { root = hydrateRoot(document.body, createElement(Page)); });

it.each<[string, ComponentType, Record<string, string>, string, Record<string, string>, string]>([
  ["login", Login, { Username: "seat1", Password: "long enough" }, "/api/auth/login", { username: "seat1", password: "long enough" }, "/"],
  ["register", Register, { "Invite code": "CODE", Username: "seat1", Password: "long enough" }, "/api/auth/register",
    { inviteCode: "CODE", username: "seat1", password: "long enough", name: "" }, "/"],
  ["admin login", AdminLogin, { Password: "long enough" }, "/api/admin/login", { password: "long enough" }, "/admin"],
])("sends a %s made before the page was ready, once", async (_, Page, fields, url, body, next) => {
  await showUnready(Page);
  for (const [placeholder, value] of Object.entries(fields)) type(placeholder, value);
  // The browser itself must not send the form: that reloads the page and loses what was typed.
  expect(send()).toBe(false);
  expect(sent).toEqual([]);
  await ready(Page);
  expect(sent).toEqual([[url, body]]);
  expect(push).toHaveBeenCalledExactlyOnceWith(next);
});

it.each([false, true])("keeps what was typed when a login is refused (sent before the page was ready: %s)", async (early) => {
  answer = Response.json({ error: "Wrong username or password" }, { status: 401 });
  await showUnready(Login);
  if (!early) await ready(Login);
  type("Username", "seat1");
  type("Password", "typo");
  await act(async () => { send(); });
  if (early) await ready(Login);
  expect(sent).toHaveLength(1);
  expect(document.body.textContent).toContain("Wrong username or password");
  expect(document.querySelector<HTMLInputElement>('input[placeholder="Username"]')!.value).toBe("seat1");
});

it("keeps what was corrected while an early login was still being refused", async () => {
  const refusal = Promise.withResolvers<Response>();
  answer = refusal.promise;
  await showUnready(Login);
  type("Username", "seat1");
  type("Password", "typo");
  send();
  await ready(Login);
  type("Password", "the right one");
  await act(async () => refusal.resolve(Response.json({ error: "Wrong username or password" }, { status: 401 })));
  expect(document.body.textContent).toContain("Wrong username or password");
  expect(document.querySelector<HTMLInputElement>('input[placeholder="Password"]')!.value).toBe("the right one");
});

it("says so when an early admin login cannot reach the server", async () => {
  const lost = Promise.withResolvers<Response>();
  answer = lost.promise;
  await showUnready(AdminLogin);
  send();
  await ready(AdminLogin);
  await act(async () => lost.reject(new TypeError("Failed to fetch")));
  expect(document.body.textContent).toContain("Failed to fetch");
});
