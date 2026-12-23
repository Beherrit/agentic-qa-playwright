import React from 'react';
import { createRoot } from 'react-dom/client';
import { deliveryFee } from './price.js';

function Checkout() {
  const [subtotal, setSubtotal] = React.useState(49);
  return <>
    <label>Subtotal <input type="number" value={subtotal}
      onChange={event => setSubtotal(Number(event.target.value))} /></label>
    <output aria-label="Delivery">Delivery fee: ${deliveryFee(subtotal)}</output>
  </>;
}

createRoot(document.getElementById('checkout')).render(<Checkout />);
