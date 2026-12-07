import { parentPort } from "node:worker_threads";

import { errorMessage } from "../model.ts";
import { readCollection, updateCollection } from "./collection.ts";
import type { CollectionRequest, CollectionResponse } from "./processing.ts";

const port = parentPort;
if (!port) throw new Error("Collection processing requires a worker port.");

port.on("message", (request: CollectionRequest) => {
  let response: CollectionResponse;

  try {
    const value =
      request.kind === "read" ? readCollection(request.options) : updateCollection(request.options);
    response = { status: "success", value };
  } catch (error) {
    response = { status: "error", message: errorMessage(error) };
  }

  port.postMessage(response);
});
