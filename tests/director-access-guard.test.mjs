import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";

const guardUrl = new URL("../src/components/auth/SchoolAccessGuard.tsx", import.meta.url).href;
const reactMock = `data:text/javascript,${encodeURIComponent(`
export const useMemo = (fn) => fn();
export const useRef = (value) => ({ current: value });
export const useState = (value) => [value, () => {}];
export const useEffect = (fn) => { fn(); };
`)}`;
const jsxMock = `data:text/javascript,${encodeURIComponent(`
export const Fragment = Symbol.for("react.fragment");
export const jsx = () => null;
export const jsxs = () => null;
`)}`;
const navigationMock = `data:text/javascript,${encodeURIComponent(`
export const usePathname = () => globalThis.directorGuardPath;
export const useRouter = () => globalThis.directorGuardRouter;
`)}`;
const supabaseMock = `data:text/javascript,${encodeURIComponent(
  "export const createClient = () => globalThis.directorGuardClient;",
)}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "react") return { url: reactMock, shortCircuit: true };
    if (specifier === "react/jsx-runtime") return { url: jsxMock, shortCircuit: true };
    if (specifier === "next/navigation") return { url: navigationMock, shortCircuit: true };
    if (specifier === "@/lib/supabase/client") return { url: supabaseMock, shortCircuit: true };
    if (specifier === "@/lib/auth/public-path") {
      return { url: new URL("../src/lib/auth/public-path.ts", import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === guardUrl) {
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
        }).outputText,
      };
    }
    return nextLoad(url, context);
  },
});

const { default: SchoolAccessGuard } = await import(guardUrl);

async function check(path, profile) {
  const calls = { paths: [], membershipQueries: 0, signOuts: 0 };
  globalThis.directorGuardPath = path;
  globalThis.directorGuardRouter = { replace: (value) => calls.paths.push(value) };
  globalThis.directorGuardClient = {
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      getUser: async () => ({ data: { user: { id: "director-1" } } }),
      signOut: async () => { calls.signOuts++; },
    },
    from(table) {
      if (table === "school_users") calls.membershipQueries++;
      const query = {
        select() { return query; },
        eq() { return query; },
        limit() { return query; },
        maybeSingle: async () => ({ data: table === "user_profiles" ? profile : null, error: null }),
      };
      return query;
    },
  };
  SchoolAccessGuard({ children: null });
  await new Promise((resolve) => setImmediate(resolve));
  return calls;
}

test("active Directors can access their portal without a school membership", async () => {
  const calls = await check("/director/schools/new", { platform_role: "school_director", is_active: true });
  assert.deepEqual(calls, { paths: [], membershipQueries: 0, signOuts: 0 });
});

test("Directors are redirected from school pages without accessing memberships", async () => {
  const calls = await check("/dashboard", { platform_role: "school_director", is_active: true });
  assert.deepEqual(calls, { paths: ["/director"], membershipQueries: 0, signOuts: 0 });
});

test("inactive Directors are signed out instead of entering the portal", async () => {
  const calls = await check("/director", { platform_role: "school_director", is_active: false });
  assert.deepEqual(calls, { paths: ["/login"], membershipQueries: 0, signOuts: 1 });
});

test("school accounts still require an active school membership", async () => {
  const calls = await check("/dashboard", { platform_role: "user", is_active: true });
  assert.deepEqual(calls, { paths: ["/login?reason=no-school"], membershipQueries: 1, signOuts: 1 });
});

test("parent pages do not require a staff membership or sign parents out", async () => {
  for (const path of ["/parent/dashboard", "/parent/change-password"]) {
    const calls = await check(path, null);
    assert.deepEqual(calls, { paths: [], membershipQueries: 0, signOuts: 0 }, path);
  }
});

test("other parent paths do not bypass the school guard", async () => {
  const calls = await check("/parent/unrecognized", null);
  assert.deepEqual(calls, { paths: ["/login?reason=no-school"], membershipQueries: 1, signOuts: 1 });
});

test("the password recovery page is accessible without a school membership", async () => {
  const calls = await check("/auth/update-password", null);
  assert.deepEqual(calls, { paths: [], membershipQueries: 0, signOuts: 0 });
  const other = await check("/auth/unrecognized", null);
  assert.deepEqual(other, { paths: ["/login?reason=no-school"], membershipQueries: 1, signOuts: 1 });
});
