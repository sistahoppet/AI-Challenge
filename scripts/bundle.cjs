// Build the same import graph used by the served application into one classic script.
const fs = require('node:fs');
const path = require('node:path');

async function compile(root, entry) {
  let esbuild;
  try {
    esbuild = require('esbuild');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    throw new Error('Install the development dependencies with npm ci --ignore-scripts.');
  }
  const sources = fs.realpathSync(path.join(root, 'js'));
  const localModules = {
    name: 'explorer-source-files',
    setup(build) {
      build.onResolve({ filter: /.*/ }, ({ kind, path: requested, resolveDir }) => {
        if (kind !== 'entry-point' && !/^\.{1,2}\//.test(requested))
          return { errors: [{ text: 'Explorer modules must use relative imports.' }] };
        const target = fs.realpathSync(path.resolve(resolveDir || root, requested));
        const relative = path.relative(sources, target);
        if (
          relative.startsWith('..' + path.sep) ||
          path.isAbsolute(relative) ||
          !relative.endsWith('.js')
        )
          return { errors: [{ text: 'Module is outside the public JavaScript source tree.' }] };
        return { path: target };
      });
    }
  };
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    write: false,
    metafile: true,
    logLevel: 'silent',
    plugins: [localModules]
  });
  return { code: result.outputFiles[0].text, inputs: Object.keys(result.metafile.inputs).sort() };
}

if (require.main === module) {
  const [root, entry] = process.argv.slice(2);
  compile(root, entry)
    .then((result) => process.stdout.write(JSON.stringify(result)))
    .catch((error) => {
      process.stderr.write(
        (error.errors || [error]).map((item) => item.text || item.message).join('\n')
      );
      process.exitCode = 1;
    });
}

module.exports = { compile };
