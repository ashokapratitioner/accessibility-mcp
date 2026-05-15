# Accessibility MCP

An advanced MCP (Model Context Protocol) server designed for comprehensive accessibility checking and rule validation in modern web applications. Specifically tailored for React and Material-UI (MUI) codebases, this tool goes beyond basic static analysis to detect sophisticated accessibility gaps often missed by standard scanners. It enforces WCAG 2.2 AA, Section 508 standards, and integrates seamlessly with ESLint (`jsx-a11y`) to ensure robust compliance. Features include deep ARIA cross-reference validation, context-aware decorative element detection, and intuitive console reporting for both accessibility and code quality violations.

## Installation

Install the package globally or locally:

```bash
npm install -g accessibility-mcp
```

Or install locally in your project:

```bash
npm install accessibility-mcp
```

## Configuration

Add the following to your `mcp.json` configuration file (used by Cursor, Copilot, and other MCP-compatible tools):

### Global Installation

```json
{
  "mcpServers": {
    "accessibility": {
      "command": "node",
      "args": [
        "/path/to/global/node_modules/accessibility-mcp/build/index.js"
      ]
    }
  }
}
```

### Local Installation

```json
{
  "mcpServers": {
    "accessibility": {
      "command": "node",
      "args": [
        "./node_modules/accessibility-mcp/build/index.js"
      ]
    }
  }
}
```

### Using npx (Recommended)

```json
{
  "mcpServers": {
    "accessibility": {
      "command": "npx",
      "args": [
        "accessibility-mcp"
      ]
    }
  }
}
```

## Features

- **Rule-based checking**: Configurable rules for code quality and accessibility
- **TypeScript support**: Designed for TypeScript codebases
- **MCP integration**: Works seamlessly with Cursor, Copilot, and other MCP tools

## Available Tools

### checkRules

Scans a TypeScript file for rule violations.

**Parameters:**
- `filePath` (string): Path to the TypeScript file to check

**Example usage in Cursor/Copilot:**
```
Check accessibility rules in src/components/Button.tsx
```

## Rules Configuration

The tool comes with a default set of rules in `rules.json`. Current rules include:

- **no-todo**: Detects TODO comments that should be removed
- **no-console**: Detects console.log calls that should be removed

## Development

To build the project:

```bash
npm run build
```

To start the MCP server directly:

```bash
npm start
```

## License

ISC 