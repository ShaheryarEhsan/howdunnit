import { app } from 'electron';
import { loadEmbedder } from '../../../../src/main/brain/embed/embedder';
import { embedderWhenLoaded, type SemanticDeps } from '../../../../src/main/services/notes/semantic';

// Electron main process: semantic search is on only when the model actually loads.
const modelDir = process.env.HOWDUNNIT_MODEL_DIR;
if (!modelDir) {
  console.error('semantic-search:off');
  app.exit(1);
}

app.disableHardwareAcceleration();
app
  .whenReady()
  .then(async () => {
    const deps = {
      modelDir: () => modelDir,
      load: loadEmbedder,
      indexPath: () => '',
      exists: () => false,
      open: () => {
        throw new Error('unused');
      },
      notesInUse: () => false,
      sync: async () => ({ embedded: 0, left: 0, stopped: false }),
      now: () => 0,
    } as SemanticDeps;
    const embedder = await embedderWhenLoaded(deps);
    if (!embedder) {
      console.log('semantic-search:off');
      app.exit(1);
      return;
    }
    const vector = await embedder.embed('a short note', 'passage');
    await embedder.close();
    console.log(vector.length === 384 ? 'semantic-search:on' : 'semantic-search:off');
    app.exit(vector.length === 384 ? 0 : 1);
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    console.log('semantic-search:off');
    app.exit(1);
  });
