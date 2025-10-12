# [2.0.0](https://github.com/dseeker/mcp-tiptap-editor/compare/v1.0.1...v2.0.0) (2025-10-12)


* feat!: Major version 2.0.0 with grouped tool architecture ([b4216a9](https://github.com/dseeker/mcp-tiptap-editor/commit/b4216a93c27fcfe461b8083f1130019467d5e0e1))


### BREAKING CHANGES

* Completely restructured MCP tool API from 65+ flat tools to 9 grouped modules. All tool invocations now require 'tool' and 'operation' parameters. For example, the previous 'insert_text' tool is now called as {tool: 'edit', operation: 'insert_text', ...}. This affects all MCP client implementations and requires updating integration code.

## [1.0.1](https://github.com/dseeker/mcp-tiptap-editor/compare/v1.0.0...v1.0.1) (2025-10-11)


### Bug Fixes

* Add Bun setup and build step to release workflow ([d74b7e2](https://github.com/dseeker/mcp-tiptap-editor/commit/d74b7e244b5b51a349c6f4b37e6604ba259a1ad6))

# 1.0.0 (2025-10-11)


### Bug Fixes

* Add new validation and schema dependencies ([22f24ca](https://github.com/dseeker/mcp-tiptap-editor/commit/22f24ca1a9c5e23bcecf3743b3c007c626a2220a))
* Add retry logic to dependency installation in CI ([8f72a1b](https://github.com/dseeker/mcp-tiptap-editor/commit/8f72a1b03da35acaee5715d0d86e0a76e8b1b239))
* Add test document and update test file paths ([9fa8b0a](https://github.com/dseeker/mcp-tiptap-editor/commit/9fa8b0ae8496721964d1edb519e959e4f24213d7))
* indentation in release workflow steps ([320fe6f](https://github.com/dseeker/mcp-tiptap-editor/commit/320fe6fc96ba8d13d1ddb6f078bda7660be50138))
* Refactor tests to use TipTapClient and improve line-column mapping ([d7d0e42](https://github.com/dseeker/mcp-tiptap-editor/commit/d7d0e4203af11d6657428b9509fdf5dea4944bf0))
* Remove npm cache from Node setup in release workflow ([face41a](https://github.com/dseeker/mcp-tiptap-editor/commit/face41a97feb1ce89230edc6fdf68c55e4b6811e))
* Update repository URLs in package.json ([cc92649](https://github.com/dseeker/mcp-tiptap-editor/commit/cc92649b03ce12fd5e5974c6b2ba42d2f2901be5))
