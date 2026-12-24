// The address of a business on one line, as people write it in its country, and on the pages of a site. The admin takes addressOrder for its fields.
import { afterEach, expect, it } from 'vitest';
import { addressOrder, postalAddress } from '../src/core/address.js';
import { makeEnv, type Env } from './helpers.js';

let env: Env | undefined;
afterEach(() => { env?.close(); env = undefined; });

const line = (street: string, locality: string, region: string, postalCode: string, country: string, locale?: string) => postalAddress({ street, locality, region, postalCode, country }, locale);

it('goes the way of the country', () => {
  for (const [written, ...parts] of [
    ['1 Main Street, Springfield, IL 62701', '1 Main Street', 'Springfield', 'IL', '62701', 'US'],
    ['12 Lê Lợi, Quận 1, TP. Hồ Chí Minh 700000', '12 Lê Lợi', 'Quận 1', 'TP. Hồ Chí Minh', '700000', 'VN'],
    ['1 High Street, Canterbury, Kent CT1 2AB', '1 High Street', 'Canterbury', 'Kent', 'CT1 2AB', 'GB'],
    ['Lindenstraße 1, 10115 Berlin', 'Lindenstraße 1', 'Berlin', 'Berlin', '10115', 'DE'],
    ['Hauptplatz 1, 8010 Graz', 'Hauptplatz 1', 'Graz', 'Steiermark', '8010', 'at'],
    ['1 rue du Port, 13002 Marseille', '1 rue du Port', 'Marseille', '', '13002', 'FR'],
    ['Storgata 1, 0155 Oslo', 'Storgata 1', 'Oslo', '', '0155', 'NO'],
    ['Calle Mayor 1, 28013 Madrid', 'Calle Mayor 1', 'Madrid', 'Madrid', '28013', 'ES'],
    ['Calle Mayor 1, 43201 Reus (Tarragona)', 'Calle Mayor 1', 'Reus', 'Tarragona', '43201', 'ES'],
    ['〒150-0001 東京都渋谷区神宮前1-2-3', '神宮前1-2-3', '渋谷区', '東京都', '150-0001', 'JP'],
    ['上海市浦东新区世纪大道1号 200120', '世纪大道1号', '浦东新区', '上海市', '200120', 'CN'],
    ['上海市世纪大道1号', '世纪大道1号', '上海市', '上海市', '', 'CN'],
    ['100台北市中正區重慶南路1號', '重慶南路1號', '中正區', '台北市', '100', 'TW'],
    ['서울특별시 종로구 세종대로 1 (03172)', '세종대로 1', '종로구', '서울특별시', '03172', 'KR'],
    ['1 MG Road, Bengaluru, Karnataka – 560001', '1 MG Road', 'Bengaluru', 'Karnataka', '560001', 'IN'],
    ['1 Janpath, New Delhi – 110001', '1 Janpath', 'New Delhi', '', '110001', 'IN'],
    ['Rua do Porto 1, Recife, 50030-230', 'Rua do Porto 1', 'Recife', '', '50030-230', 'BR'],
    // In Latin letters an address in Japan goes the usual way.
    ['1-2-3 Jingumae, Shibuya-ku, Tokyo 150-0001', '1-2-3 Jingumae', 'Shibuya-ku', 'Tokyo', '150-0001', 'JP'],
  ] as const) expect(line(...(parts as unknown as [string, string, string, string, string]))).toBe(written);
});

it('knows a country by its name too, and by the script when it is missing', () => {
  expect(line('Lindenstraße 1', 'Berlin', '', '10115', 'Germany')).toBe('Lindenstraße 1, 10115 Berlin');
  expect(line('Lindenstraße 1', 'Berlin', '', '10115', 'Deutschland', 'de')).toBe('Lindenstraße 1, 10115 Berlin');
  for (const country of ['日本', 'Japan', '']) expect(line('神宮前1-2-3', '渋谷区', '東京都', '〒150-0001', country, 'ja')).toBe('〒150-0001 東京都渋谷区神宮前1-2-3');
  expect(line('世纪大道1号', '浦东新区', '上海市', '200120', '')).toBe('上海市浦东新区世纪大道1号 200120');
  expect(line('1 Main Street', 'Springfield', 'IL', '62701', 'Somewhere', 'not a language')).toBe('1 Main Street, Springfield, IL 62701');
});

it('has no sign too many where a part is missing', () => {
  for (const country of ['US', 'DE', 'ES', 'TR', 'HU', 'BR', 'AU', 'NZ', 'IN', 'MX', 'JP', 'CN', 'KR', '']) for (let which = 1; which < 16; which++) {
    const [street, locality, region, postalCode] = ['Road 1', 'Town', 'Region', '12345'].map((x, i) => (which & (1 << i) ? x : ''));
    const text = line(street!, locality!, region!, postalCode!, country);
    expect(text, `${country} ${which}`).toMatch(/^(?:Road 1|Town|Region|12345)(?:(?:, | |\/| – | - | \()(?:Road 1|Town|Region|12345)\)?)*$/);
    for (const part of [street, locality, postalCode]) expect(text).toContain(part);
  }
  expect([postalAddress(undefined), postalAddress({}), postalAddress({ country: 'DE' })]).toEqual(['', '', '']);
});

it('gives the parts in their order for the fields of a form', () => {
  expect(addressOrder('US')).toEqual(['street', 'locality', 'region', 'postalCode']);
  expect(addressOrder()).toEqual(addressOrder('US'));
  expect(addressOrder('DE')).toEqual(['street', 'postalCode', 'locality', 'region']);
  expect(addressOrder('日本', 'ja')).toEqual(['postalCode', 'region', 'locality', 'street']);
});

it('stands that way in the footer, in the slots and for assistants, and in fields for search engines', async () => {
  const address = { street: '神宮前1-2-3', locality: '渋谷区', region: '東京都', postalCode: '150-0001', country: 'JP' }, written = '〒150-0001 東京都渋谷区神宮前1-2-3';
  const e = env = await makeEnv({ locales: ['ja'] });
  await e.ok('site.update', { patch: { business: { address } } });
  await e.ok('sections.create', { page: 'home', html: '<section class="kz-section"><kz-slot name="contact"></kz-slot><p id="own"><kz-slot name="business" field="address"></kz-slot></p><kz-slot name="map"></kz-slot></section>' });
  await e.ok('publish');
  const html = await (await e.get('/')).text();
  expect(html.split(written)).toHaveLength(5); // contact, field, map and footer
  expect(html).toContain(encodeURIComponent(written)); // the link to the map
  const fields = [...html.matchAll(/<script type="application\/ld\+json">([^<]+)</g)].map((m) => JSON.parse(m[1]!)).find((x) => x.address).address;
  expect(fields).toMatchObject({ streetAddress: address.street, addressLocality: address.locality, addressRegion: address.region, postalCode: address.postalCode, addressCountry: 'JP' });
  expect(await (await e.get('/llms.txt')).text()).toContain(`- Address: ${written}, JP`);
});
