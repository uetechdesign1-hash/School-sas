import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";

const componentUrl = new URL("../src/components/teacher/teaching-workspace.tsx", import.meta.url).href;
const fakeReact = `data:text/javascript,${encodeURIComponent(`
  export const useState = (...args) => globalThis.plan3Hooks.useState(...args);
  export const useEffect = (...args) => globalThis.plan3Hooks.useEffect(...args);
  export const useCallback = (callback) => callback;
`)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === componentUrl && specifier === "react") return { url: fakeReact, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === componentUrl) return {
      format: "module",
      source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
      }).outputText,
      shortCircuit: true,
    };
    return nextLoad(url, context);
  },
});
const { TeachingWorkspace } = await import(componentUrl);
function elements(node) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  return [node, ...elements(node.props?.children)];
}
const text = (node) => typeof node === "string" ? node : Array.isArray(node) ? node.map(text).join("") : text(node?.props?.children ?? "");
async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.fail("Timed out waiting for teaching UI");
}

test("teacher can save attendance and publish a homework draft", async () => {
  const state = [];
  let index = 0, effectRan = false;
  globalThis.plan3Hooks = {
    useState(initial) {
      const current = index++;
      if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
      return [state[current], (value) => { state[current] = typeof value === "function" ? value(state[current]) : value; }];
    },
    useEffect(effect) { if (!effectRan) { effectRan = true; effect(); } },
  };
  const render = () => { index = 0; return elements(TeachingWorkspace({ schoolId: "school", yearId: "year", classId: "class", sectionId: null })); };
  const button = (label) => render().find((node) => node.type === "button" && text(node) === label);
  const posts = [];
  const data = {
    students: [{ id: "student", first_name: "Student", middle_name: null, last_name: null, admission_no: "1" }],
    records: [{ id: "homework", student_id: null, kind: "homework", title: "Read", body: "Chapter", record_date: "2027-01-01", published: false, marks_obtained: null, marks_max: null }],
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    if (options?.method === "POST") { posts.push(JSON.parse(options.body)); return Response.json({ id: "saved" }); }
    return Response.json(data);
  };
  try {
    render();
    await waitFor(() => render().some((node) => node.type === "form"));
    const select = render().find((node) => node.type === "select" && elements(node).some((item) => item.type === "option" && item.props.value === "student"));
    select.props.onChange({ target: { value: "student" } });
    render().find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    await waitFor(() => posts.length === 1 && button("Save record") && !button("Save record").props.disabled);
    assert.equal(posts[0].kind, "attendance");
    assert.equal(posts[0].studentId, "student");
    assert.equal(posts[0].sectionId, null);
    button("Edit").props.onClick();
    render().find((node) => node.type === "input" && node.props.type === "checkbox").props.onChange({ target: { checked: true } });
    render().find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
    await waitFor(() => posts.length === 2 && button("Save record") && !button("Save record").props.disabled);
    assert.equal(posts[1].id, "homework");
    assert.equal(posts[1].kind, "homework");
    assert.equal(posts[1].published, true);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.plan3Hooks;
  }
});
