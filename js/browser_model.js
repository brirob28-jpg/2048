(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./learning_agent"), require("./board_simulator"));
  else root.BrowserModel = factory(root.LearningCore, root.BoardSimulator);
})(typeof globalThis !== "undefined" ? globalThis : this, function (core, simulator) {
  "use strict";
  const MODEL = "edge-row-corner-square-d4-base16-f64-v1";

  // Metadata is optional and informational; the weight checksum remains mandatory.
  function validateMetadata(value) {
    if (value === undefined) return null;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid training metadata");
    const keys = ["totalGames", "alpha", "gamma", "epsilon", "recentAverageScore"];
    if (Object.keys(value).some(key => !keys.includes(key))) throw new Error("Invalid training metadata");
    const result = {};
    for (const key of keys) {
      const item = value[key] === undefined ? null : value[key];
      if (item !== null && (typeof item !== "number" || !Number.isFinite(item) || item < 0 ||
          (key === "totalGames" && !Number.isSafeInteger(item)) ||
          (["alpha", "gamma", "epsilon"].includes(key) && item > 1))) throw new Error("Invalid training metadata");
      result[key] = item;
    }
    return Object.freeze(result);
  }

  // Returns only an inference interface: no weights or training methods escape.
  async function load(data, options = {}) {
    if (!data || data.format !== "2048-browser-model" || data.version !== 1 ||
        data.model !== MODEL || data.weightCount !== core.PARAMETER_COUNT ||
        data.encoding !== "float64-le-base64" || typeof data.weights !== "string" ||
        !/^[0-9a-f]{64}$/.test(data.weightsSha256)) throw new Error("Incompatible or malformed model");
    const metadata = validateMetadata(data.training);
    let binary;
    try { binary = atob(data.weights); } catch (_) { throw new Error("Invalid model weights encoding"); }
    if (binary.length !== core.PARAMETER_COUNT * 8 || btoa(binary) !== data.weights) throw new Error("Invalid model weights length or encoding");
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const cryptoAPI = options.crypto || globalThis.crypto;
    if (!cryptoAPI || !cryptoAPI.subtle) throw new Error("Model verification requires Web Crypto; use localhost or HTTPS");
    const hash = await cryptoAPI.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
    if (hex !== data.weightsSha256) throw new Error("Model checksum mismatch");
    const agent = new core.LearningAgent({ rng: options.rng || Math.random });
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < core.PARAMETER_COUNT; i++) {
      const weight = view.getFloat64(i * 8, true);
      if (!Number.isFinite(weight)) throw new Error("Model contains non-finite weights");
      agent.weights[i] = weight;
    }
    return Object.freeze({
      metadata,
      getBestMove(grid) {
        const action = agent.selectAction(simulator.fromGrid(grid), { epsilon: 0 });
        return action ? action.direction : null;
      },
      // A copy allows verification without exposing the active model for mutation.
      copyWeights() { return agent.weights.slice(); }
    });
  }
  async function encode(weights, options = {}) {
    const metadata = validateMetadata(options.metadata);
    if (!weights || weights.length !== core.PARAMETER_COUNT) throw new Error("Invalid model weight count");
    const bytes = new Uint8Array(core.PARAMETER_COUNT * 8);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < weights.length; i++) {
      if (!Number.isFinite(weights[i])) throw new Error("Model contains non-finite weights");
      view.setFloat64(i * 8, weights[i], true);
    }
    const cryptoAPI = options.crypto || globalThis.crypto;
    if (!cryptoAPI || !cryptoAPI.subtle) throw new Error("Saving requires Web Crypto; use localhost or HTTPS");
    const hash = await cryptoAPI.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    const result = { format: "2048-browser-model", version: 1, model: MODEL, weightCount: core.PARAMETER_COUNT,
      encoding: "float64-le-base64", weights: btoa(binary), weightsSha256: hex };
    if (metadata) result.training = metadata;
    return result;
  }
  return { load, encode };
});
