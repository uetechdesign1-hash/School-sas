import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";

const componentUrl = new URL("../src/components/teacher/class-teacher-manager.tsx", import.meta.url).href;
const fakeReact = `data:text/javascript,${encodeURIComponent(`
  export const useState = (...args) => globalThis.managerHooks.useState(...args);
  export const useEffect = (...args) => globalThis.managerHooks.useEffect(...args);
`)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === componentUrl && specifier === "react") return { url: fakeReact, shortCircuit: true };
    if (context.parentURL === componentUrl && specifier === "./assignment-batch") {
      return nextResolve(new URL("../src/components/teacher/assignment-batch.ts", import.meta.url).href, context);
    }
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

const { ClassTeacherManager } = await import(componentUrl);

function elements(node) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  return [node, ...elements(node.props?.children)];
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.fail("Timed out waiting for UI state");
}

test("partial conflict requires reload and retries only the failed target with fresh assignment", async () => {
  const state = [];
  let index = 0;
  let effectRan = false;
  globalThis.managerHooks = {
    useState(initial) {
      const current = index++;
      if (!(current in state)) state[current] = initial;
      return [state[current], (value) => { state[current] = typeof value === "function" ? value(state[current]) : value; }];
    },
    useEffect(effect) { if (!effectRan) { effectRan = true; effect(); } },
  };
  const render = () => { index = 0; return elements(ClassTeacherManager({ schoolId: "school" })); };
  const text = (node) => typeof node === "string" ? node : Array.isArray(node) ? node.map(text).join("") : text(node?.props?.children ?? "");
  const button = (label) => render().find((node) => node.type === "button" && text(node).includes(label));
  const originalFetch = globalThis.fetch;
  const posts = [];
  let loads = 0;
  const data = {
    years: [{ id: "year", name: "Current", is_current: true, archived_at: null }],
    classes: [{ id: "a", name: "Class A" }, { id: "b", name: "Class B" }],
    sections: [], staff: [{ id: "teacher", first_name: "Teacher", status: "active" }], assignments: [],
  };
  globalThis.fetch = async (url, options) => {
    if (options?.method === "POST") {
      posts.push(JSON.parse(options.body));
      if (posts.length === 2) return Response.json({ error: "Reload the latest assignments." }, { status: 409 });
      return Response.json({ ok: true });
    }
    if (String(url).includes("check=1")) return Response.json({ ok: true });
    loads++;
    return Response.json(data);
  };
  try {
    render();
    await waitFor(() => button("Class Teacher Assignment"));
    button("Class Teacher Assignment").props.onClick();
    await waitFor(() => render().filter((node) => node.type === "input" && node.props.type === "checkbox").length === 2);
    const teacherSelect = render().find((node) => node.type === "select" && elements(node).some((child) => child.type === "option" && child.props.value === "teacher"));
    teacherSelect.props.onChange({ target: { value: "teacher" } });
    for (const checkbox of render().filter((node) => node.type === "input" && node.props.type === "checkbox")) {
      checkbox.props.onChange({ target: { checked: true } });
    }
    button("Assign teacher to selected").props.onClick();
    await waitFor(() => button("Reload latest assignments"));
    assert.equal(posts.length, 2);
    assert.equal(button("Assign teacher to selected").props.disabled, true);
    assert.match(text(render()), /Class A.*Saved/);
    assert.match(text(render()), /Class B.*Conflict/);
    data.assignments.push({
      id: "new-assignment", academic_year_id: "year", class_id: "b", section_id: null,
      staff_id: "another", staff_name: "Another teacher", unassigned_at: null,
    });
    button("Reload latest assignments").props.onClick();
    await waitFor(() => !button("Reload latest assignments"));
    assert.equal(loads, 2);
    assert.match(text(render()), /Another teacher/);
    button("Assign teacher to selected").props.onClick();
    await waitFor(() => posts.length === 3);
    assert.equal(posts[2].classId, "b");
    assert.equal(posts[2].expectedAssignmentId, "new-assignment");
    await waitFor(() => loads === 3 && !button("Close").props.disabled);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.managerHooks;
  }
});
