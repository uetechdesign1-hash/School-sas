import assert from "node:assert/strict";
import test from "node:test";
import { getPasswordRecoveryOrigin } from "../src/lib/auth/public-origin.ts";

test("production password recovery always uses the canonical site", () => {
  const nodeEnv = process.env.NODE_ENV;
  const vercelEnv = process.env.VERCEL_ENV;
  try {
    process.env.NODE_ENV = "production";
    for (const url of ["http://localhost:3000/api/auth/forgot-password", "https://untrusted.example/api"]) {
      assert.equal(getPasswordRecoveryOrigin(new Request(url)), "https://scbcloud.in");
    }
    process.env.NODE_ENV = "development";
    process.env.VERCEL_ENV = "production";
    assert.equal(getPasswordRecoveryOrigin(new Request("http://localhost:3000")), "https://scbcloud.in");
  } finally {
    if (nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = nodeEnv;
    if (vercelEnv === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = vercelEnv;
  }
});

test("local development can still use localhost", () => {
  const nodeEnv = process.env.NODE_ENV;
  const vercelEnv = process.env.VERCEL_ENV;
  const vercelUrl = process.env.VERCEL_URL;
  try {
    process.env.NODE_ENV = "development";
    delete process.env.VERCEL_ENV;
    delete process.env.VERCEL_URL;
    assert.equal(getPasswordRecoveryOrigin(new Request("http://localhost:3000")), "http://localhost:3000");
  } finally {
    if (nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = nodeEnv;
    if (vercelEnv === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = vercelEnv;
    if (vercelUrl === undefined) delete process.env.VERCEL_URL; else process.env.VERCEL_URL = vercelUrl;
  }
});
