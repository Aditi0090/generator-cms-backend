const client = require("../../config/huggingface");
const logger = require("../logger");

// Free option: the official FLUX.1-schnell Space on Hugging Face (runs on ZeroGPU).
// Hugging Face no longer gives free accounts Inference Provider credits, but
// free accounts do get a daily ZeroGPU quota, which this uses.
const SPACE_API = "https://black-forest-labs-flux-1-schnell.hf.space/gradio_api";

function authHeaders() {
  const token = process.env.HUGGING_FACE_API_KEY;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function generateWithSpace(prompt, dimension) {
  // Step 1: queue the job
  const startRes = await fetch(`${SPACE_API}/call/infer`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({
      // [prompt, seed, randomize_seed, width, height, num_inference_steps]
      data: [prompt, 0, true, dimension.width, dimension.height, 4],
    }),
  });
  if (!startRes.ok) {
    throw new Error(`Space request failed with status ${startRes.status}`);
  }
  const { event_id } = await startRes.json();

  // Step 2: wait for the result (server-sent events stream)
  const resultRes = await fetch(`${SPACE_API}/call/infer/${event_id}`, {
    headers: authHeaders(),
  });
  const text = await resultRes.text();

  if (text.includes("event: error")) {
    const msg = text.split("data:").pop().trim();
    throw new Error(`Space returned an error: ${msg || "unknown (quota may be used up)"}`);
  }

  const dataLine = text
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .pop();
  const data = JSON.parse(dataLine.slice(5).trim());
  const fileUrl = data?.[0]?.url;
  if (!fileUrl) {
    throw new Error("Space did not return an image");
  }

  // Step 3: download the image. Response has arrayBuffer(), like the old Blob.
  const imageRes = await fetch(fileUrl, { headers: authHeaders() });
  if (!imageRes.ok) {
    throw new Error(`Could not download image (status ${imageRes.status})`);
  }
  return imageRes;
}

async function generateWithInferenceProviders(prompt, dimension) {
  return await client.textToImage({
    provider: "auto",
    model: "black-forest-labs/FLUX.1-schnell",
    inputs: prompt,
    parameters: {
      num_inference_steps: 5,
      width: dimension.width,
      height: dimension.height,
    },
  });
}

async function generateImageBlob(prompt, dimension) {
  try {
    return await generateWithSpace(prompt, dimension);
  } catch (spaceError) {
    logger.warn(
      `Free Space generation failed (${spaceError.message}), trying Inference Providers`,
    );
    // Only works if the account has paid Inference Provider credits
    return await generateWithInferenceProviders(prompt, dimension);
  }
}

module.exports = {
  generateImageBlob,
};
