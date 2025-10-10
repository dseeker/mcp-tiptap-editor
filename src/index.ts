#!/usr/bin/env node
import { FastMCP } from "fastmcp";
import dotenv from "dotenv";
import { registerTools } from "./tools/index.js";
import packageJson from "../package.json" assert { type: "json" };

const server = new FastMCP({
  name: "tiptap-editor",
  version: packageJson.version,
});

dotenv.config();
registerTools(server);

server.start({
  transportType: "stdio"
});
