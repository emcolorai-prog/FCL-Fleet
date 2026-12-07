import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base so the built site also works from a sub-folder or straight from disk.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173 },
  build: {
    rolldownOptions: {
      output: {
        // Libraries in their own chunks, so the browser keeps them cached across app releases.
        codeSplitting: {
          groups: [
            { name: 'supabase', test: /node_modules[\/]@supabase[\/]/ },
            { name: 'react', test: /node_modules[\/](react|react-dom|react-router|scheduler)[\/]/ },
            { name: 'vendor', test: /node_modules[\/]/ },
          ],
        },
      },
    },
  },
});
