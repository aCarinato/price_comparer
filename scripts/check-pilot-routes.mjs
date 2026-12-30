import assert from "node:assert/strict";

const port = Number(process.argv[2]);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, "Pass the port of a local pilot build");
const origin = "http://127.0.0.1:" + port;
const home = await fetch(origin, { redirect: "error" });
assert.ok(home.ok);
assert.match(await home.text(), />Beta</, "Expected the hosted pilot interface");
for (const [path, methods] of Object.entries({
  "auth-sessions": ["GET", "HEAD", "POST", "PUT", "DELETE"],
  "batch-search": ["GET", "HEAD", "POST", "DELETE"],
  search: ["POST"],
})) {
  for (const method of methods) {
    const response = await fetch(origin + "/api/" + path + "?mode=local", {
      method, redirect: "error", headers: { origin, "content-type": "application/json" },
      ...(["POST", "PUT"].includes(method) && { body: "{}" }),
    });
    assert.equal(response.status, 404, method + " " + path);
    assert.equal(await response.text(), "");
  }
  console.log("PASS 404", path, methods.join(" "));
}
