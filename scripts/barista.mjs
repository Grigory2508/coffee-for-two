// Бот-бариста для e2e и тура: читает заказ выбранного гостя (data-want) и проходит шаги сборки.
// На панели — только шаги этого заказа (десерт — последним), поэтому бот просто выбирает нужное на текущем шаге.
export async function baristaStep(page) {
  const card = page.locator('.order-card.on');
  if (!(await card.count())) return 'idle';
  const want = JSON.parse((await card.getAttribute('data-want', { timeout: 300 }).catch(() => null)) ?? 'null');
  if (!want) return 'idle';
  const panel = page.locator('.bottom-panel');
  if ((await panel.getAttribute('data-busy')) === '1') return 'busy';
  const step = await panel.getAttribute('data-step');
  if (!step) {
    await page.locator('.serve-btn:not([disabled])').click({ timeout: 300 }).catch(() => {});
    return 'served';
  }
  const value = {
    vessel: want.vessel,
    ice: want.ice ? 'true' : null,
    base: want.base,
    flavor: want.flavor,
    dairy: want.dairy ? `${want.dairy.kind}-${want.dairy.type}-${want.dairy.temp}` : null,
    texture: want.texture,
    whip: want.whip ? 'true' : null,
    water: want.water ? 'true' : null,
    topping: want.topping,
    dessert: want.ds,
  }[step];
  const key = step === 'dessert' ? `ds:${value}` : `${step}:${value}`;
  await page.locator(`[data-k="${key}"]`).click({ timeout: 300 }).catch(() => {});
  return 'step';
}
