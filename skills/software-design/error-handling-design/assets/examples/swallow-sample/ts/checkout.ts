export async function checkout(cart: { id: string }, pay: (id: string) => Promise<void>, track: (e: string) => Promise<void>) {
  try {
    await pay(cart.id);
  } catch {
    // TODO: handle
  }
  track("checkout").catch(() => {});
  return cart.id;
}
