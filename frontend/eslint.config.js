import next from "@next/eslint-plugin-next";
import js from "@eslint/js";
import typescript from "typescript-eslint";

export default typescript.config(
  { ignores: ["dist/", ".next/", "out/", "node_modules/"] },
  js.configs.recommended,
  ...typescript.configs.recommended,
  next.configs.recommended,
);
