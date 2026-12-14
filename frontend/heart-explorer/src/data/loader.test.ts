import { describe, expect, it } from "vitest";

import { fromBase64 } from "./loader";

describe("fromBase64", () => {
  it.each([0, 1, 2, 3, 4, 5, 1000, 4097])("decodes %i bytes, whatever the padding", (length) => {
    const data = crypto.getRandomValues(new Uint8Array(length));
    const text = `${btoa(String.fromCharCode(...data))}\n`;
    expect(Array.from(fromBase64(new TextEncoder().encode(text)))).toEqual(Array.from(data));
  });
});
