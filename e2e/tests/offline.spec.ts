import { expect, test } from '@playwright/test'
import { authHeaders, useVehicle, vehicles } from './helpers'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

test('the app opens offline on its last figures, keeps an entry and sends it when the network is back', async ({ page, context, request }) => {
  const ev = (await vehicles(request)).find((v) => v.powertrain === 'EV')!
  await useVehicle(page, ev.id, '/costs')
  // The service worker holds the whole build, and controls the page from the next load
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  const total = await page.getByTestId('costs-total').innerText()

  await context.setOffline(true)
  await page.goto('/costs')
  const banner = page.getByTestId('connection-banner')
  await expect(banner).toContainText(/Offline\. Data from/)
  await expect(page.getByTestId('costs-total')).toHaveText(total)

  // A page never opened on this device says so instead of staying blank
  await page.goto('/tires')
  await expect(page.getByRole('heading', { name: 'Tires' }).last()).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('You are offline')

  await page.getByTestId('mobile-quick-add-button').click()
  await page.getByTestId('add-CHARGE').click()
  await page.fill('#qc-kwh', '11.25')
  await page.fill('#qc-cost', '3.10')
  await page.getByRole('button', { name: 'Save the charge' }).click()
  await expect(page.getByText(/saved offline/)).toBeVisible()

  await context.setOffline(false)
  await expect(banner).toBeHidden()
  await expect(page.getByRole('alert')).toBeHidden()
  await expect
    .poll(async () => {
      const res = await request.get(`/api/vehicles/${ev.id}/charges?limit=5`, { headers: await authHeaders(request) })
      return JSON.stringify(await res.json())
    })
    .toContain('11.25')
})
