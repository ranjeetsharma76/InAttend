import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({plugins:[react()],server:{watch:{ignored:['**/_refs/**']},proxy:{'/api':'http://127.0.0.1:5100'}}});
