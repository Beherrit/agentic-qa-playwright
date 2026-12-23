export function deliveryFee(subtotal) {
  return subtotal >= 50 ? 0 : 5;
}
