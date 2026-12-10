# @vertesia/plugin

CLI tool to create Vertesia plugins:

- UI Plugins
- Tool Server Plugins.

To create an app you develop on your machine, use the Vertesia CLI instead: `vertesia apps local init my-app` generates the
project with this package, registers the app in your CLI profile's project and configures local sign-in. This command
generates the project only.

## Usage

```bash
# Using pnpm create
pnpm create @vertesia/plugin my-project

# Using npm create
npm create @vertesia/plugin my-project

# Using pnpm dlx (runs without installing)
pnpm dlx @vertesia/plugin my-project

# Using npx
npx @vertesia/plugin my-project

# Or install globally
pnpm install -g @vertesia/plugin
create-tool-server my-project
```

**Note:** When using `pnpm create` or `npm create`, drop the `create-` prefix from the package name.

## Features

- 📦 **Downloads template from GitHub** - Always get the latest template
- ⚙️ **Template-driven configuration** - Template defines its own prompts via `template.config.json`
- 🎨 **Interactive prompts** - User-friendly CLI with validation
- 🔄 **Variable replacement** - Automatically replaces `{{VARIABLES}}` in files
- 🧹 **Smart cleanup** - Removes meta files after installation
- 📚 **Package manager agnostic** - Works with npm, pnpm, or yarn

## How It Works

1. **Downloads** the template repository from GitHub using `degit`
2. **Reads** `template.config.json` from the template to determine configuration
3. **Prompts** the user for values (project name, description, etc.)
4. **Replaces** variables in specified files (e.g., `{{PROJECT_NAME}}` → `my-project`)
5. **Runs** template lifecycle codegen when configured
6. **Cleans up** meta files (`.git`, `template.config.json`, etc.)
7. **Installs** dependencies using the configured package manager

## Configuration

All configuration is centralized in `src/configuration.ts`:

```typescript
export const config = {
  templateRepo: 'vertesiahq/plugin-template',
  templateConfigFile: 'template.config.json',
  packageManager: 'pnpm',
  // ... more options
}
```

### Template modules

Templates may expose named modules. Modules are template-defined feature groups, and a template may declare a lifecycle codegen script to wire the selected modules into the generated project.

```bash
create-plugin my-app --module default
create-plugin my-app --module assistant,examples
create-plugin my-app --module assistant --module examples
```

If no `--module` flag is provided, create-plugin selects the conventional `default` module.

When `template.config.json` contains:

```json
{
  "lifecycle": {
    "codegen": "codegen/dist/codegen.js"
  }
}
```

create-plugin writes a scaffold context JSON file and runs the script from the generated project root.
The template owns the codegen behavior; create-plugin only passes selected module names, prompt
answers, package-manager metadata, and template metadata.

### Key Configuration Options

- **`templateRepo`** - GitHub repository for the template (format: `owner/repo`)
- **`templateConfigFile`** - Name of the config file in the template
- **`packageManager`** - Which package manager to use (`npm`, `pnpm`, or `yarn`)
- **`useCache`** - Whether to cache downloaded templates

## Template Structure

The template repository should include a `template.config.json` file:

```json
{
  "version": "1.0",
  "prompts": [
    {
      "type": "text",
      "name": "PROJECT_NAME",
      "message": "Project name",
      "initial": "my-tool-server"
    },
    {
      "type": "text",
      "name": "DESCRIPTION",
      "message": "Project description",
      "initial": "A tool server for LLM integrations"
    }
  ],
  "files": [
    "package.json",
    "README.md",
    "src/server.ts"
  ],
  "removeAfterInstall": [
    ".git",
    "template.config.json"
  ]
}
```

### Template Config Schema

- **`prompts`** - Array of prompts using the [prompts](https://www.npmjs.com/package/prompts) library format
- **`files`** - List of files where variable replacement should occur
- **`removeAfterInstall`** - Files/directories to remove after installation
- **`conditionalRemove`** - Conditional file removal based on user answers

## Use as a library

The package also exports the engine behind the command, so other tools create projects the same way:

```ts
import { createProject, validateProjectName } from '@vertesia/create-plugin';

const result = await createProject({
    projectName: 'my-plugin',
    nonInteractive: true,
    modules: ['assistant'],
    // Template variables set here are not prompted for, and derived variables set here are not derived.
    answers: { REGION: 'us1' },
});
console.log(result.projectPath, result.packageManager);
```

`createProject` creates `./<projectName>` in the current working directory and throws when a step fails, with two
exceptions that match the command: when a template pre-install hook fails, dependencies are not installed and the
result says `dependenciesInstalled: false`; a failed post-install hook is only reported as a warning.
`beforeInstall`, when given, runs once the files are written and before anything is installed, with the project
path and the template variables (the prompted answers included).
A caller that ships its own copy of the version map passes `version` and `templateVersions`; otherwise
they come from this package's `package.json`.

## Development

```bash
# Install dependencies
pnpm install

# Build
pnpm build

# Test locally
pnpm test

# Watch mode
pnpm dev
```

## Publishing

```bash
# Build and publish
npm publish
```

After publishing, users can create projects with:

```bash
pnpm create @vertesia/plugin my-project
```

## Template Development

To develop a template:

1. Create a GitHub repository with your template files
2. Add a `template.config.json` file with prompts and configuration
3. Use `{{VARIABLES}}` in files where you want replacements
4. Update `src/configuration.ts` to point to your template repo
5. Test with `pnpm test` or run the built CLI directly

## Examples

### Create a project with default settings

```bash
pnpm create @vertesia/plugin my-project
```

### View help

```bash
pnpm dlx @vertesia/plugin --help
```

## License

MIT
