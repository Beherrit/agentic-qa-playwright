import { defineConfig } from 'vite';
import { deliveryFee } from './src/price.js';

export default defineConfig({
  plugins: [{
    name: 'delivery-api',
    configureServer(server) {
      server.middlewares.use('/api/delivery', (req, res) => {
        const subtotal = new URL(req.url, 'http://localhost').searchParams.get('subtotal');
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ fee: deliveryFee(Number(subtotal)) }));
      });
    },
  }],
});
