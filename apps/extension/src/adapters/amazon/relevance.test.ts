// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { loadFixture } from './fixtures';
import { parseSearch, type RawItem } from './parseSearch';
import { toPrice } from './price';
import {
  collapseVariants,
  dropAccessories,
  filterItems,
  isAccessory,
  specs,
  wantsDeviceOnly,
} from './relevance';

const item = (asin: string, over: Partial<RawItem> = {}): RawItem => ({
  asin,
  title: `Samsung Phone ${asin}`,
  price: toPrice(10000),
  rating: 4.2,
  isSponsored: false,
  url: `https://www.amazon.in/dp/${asin}`,
  ...over,
});

const asins = (items: RawItem[]) => items.map((i) => i.asin);

describe('filterItems', () => {
  it('de-dupes by ASIN and drops items without a price', () => {
    expect(asins(filterItems([item('A'), item('A'), item('B', { price: null })], {}))).toEqual(['A']);
  });

  it('applies price range in code', () => {
    const items = [
      item('LOW', { price: toPrice(999) }),
      item('MID'),
      item('HIGH', { price: toPrice(60000) }),
    ];
    expect(asins(filterItems(items, { minPrice: 1000, maxPrice: 50000 }))).toEqual(['MID']);
  });

  it('applies minRating (unrated items fail), brand and sponsored', () => {
    const items = [
      item('RATED'),
      item('LOW', { rating: 3.9 }),
      item('NONE', { rating: undefined }),
      item('APPLE', { title: 'Apple iPhone 16' }),
      item('AD', { isSponsored: true }),
    ];
    expect(asins(filterItems(items, { minRating: 4 }))).toEqual(['RATED', 'APPLE', 'AD']);
    expect(asins(filterItems(items, { brand: 'apple' }))).toEqual(['APPLE']);
    expect(asins(filterItems(items, { includeSponsored: false }))).not.toContain('AD');
  });
});

describe('accessories', () => {
  it.each([
    'Spigen Liquid Air Back Cover Case for iPhone 15, Durable Protection, Air Cushion Technology - TPU | Navy Blue',
    'boAt EnergyShroom PB331 (Magsafe) 10000mAh Magnetic Wireless Powerbank, 15W Wireless & 22.5W Wired Charging',
    'Original 25W USB Type-C Travel Adaptor Without Cable for Google Pixel, Xiaomi, Motorola, iPhone, Samsung',
    'Amazon Brand - Solimo Tempered Glass Screen Guard for Samsung Galaxy M17',
    'OnePlus Nord Buds 3r TWS Earbuds up to 54 Hours Playback, 2-mic Clear Calls',
    'Logitech K380 Multi-Device Bluetooth Keyboard',
    'Silicone Strap for Galaxy Watch 7 (20mm, Black)',
    // Seen live for "laptop under ₹5,000":
    'Portronics Bridge X USB 3.0 Type C Female to USB Male OTG Adapter',
    'Sounce 3-in-1 Screen Cleaning Kit 100ml for Laptop, Mobile, TV',
    'Zebronics NC5500D Powerful Laptop Cooler with Dual 125mm Fans',
    'Gooyo GY-2020A Educational Learning Laptop Toy with LED Display and Musical Effects',
    '15.6 Inch Laptop Backpack for Men & Women, Water Resistant',
    'HP External USB DVD-RW Drive for Laptops and Computers F6V97AA#ACJ',
  ])('flags %s', (t) => expect(isAccessory(t)).toBe(true));

  it.each([
    'Samsung Galaxy M07 Mobile (Black, 4GB RAM, 64GB Storage) | MediaTek Helio G99 | 7.6mm Slim | Without Charger',
    'Lava Bold N2 (Siachen White, 4 GB RAM, 64 GB Storage) | 13MP AI Dual Rear Camera | Charger & Phone-Case in Box',
    'Tecno POP X 5G (Ripple Green, 4GB+128GB) | 6500mAh+45W Fast Charger | IP64 Pro',
    'Redmi A5 (Jaisalmer Gold, 4GB RAM, 64GB) with 18W Charger in the box',
    'Samsung Galaxy M17e 5G Mobile (Vibe Violet, 6GB RAM, 128GB Storage, Monster 6000mAh Battery) | 120 Hz',
    'ASUS Vivobook 15, Intel Core i3-1215U 12th Gen, (8GB/512GB SSD/Windows 11/15.6"/Backlit Keyboard)',
    'Apple iPhone 16 128 GB: 5G Mobile Phone with Camera Control, A18 Chip and a Big Boost in Battery Life',
    'HP 15s Laptop, 12th Gen Intel Core i3 (8GB RAM, 512GB SSD) with Laptop Bag',
    'Lenovo IdeaPad Slim 3 Laptop for Office and Students, 13th Gen Intel Core i5',
  ])('keeps %s', (t) => expect(isAccessory(t)).toBe(false));

  it('only filters when the query is for a device, not an accessory', () => {
    expect(wantsDeviceOnly('smartphone')).toBe(true);
    expect(wantsDeviceOnly('iphone 15 mobile')).toBe(true);
    expect(wantsDeviceOnly('laptop')).toBe(true);
    expect(wantsDeviceOnly('iphone 15 case')).toBe(false);
    expect(wantsDeviceOnly('wireless earphones')).toBe(false);
    expect(wantsDeviceOnly('galaxy buds')).toBe(false);
  });

  it('drops the case and the power bank from a real "iphone 15 mobile" search', () => {
    const items = parseSearch(loadFixture('search-iphone-15-mobile'));
    const kept = dropAccessories(items, 'iphone 15 mobile');
    expect(items.length - kept.length).toBe(2);
    expect(kept.some((i) => /cover|powerbank/i.test(i.title))).toBe(false);
    expect(dropAccessories(items, 'iphone 15 case')).toHaveLength(items.length);
  });

  it('keeps every phone on a real "smartphone" results page', () => {
    const items = parseSearch(loadFixture('search-smartphone-under-50k'));
    expect(dropAccessories(items, 'smartphone')).toHaveLength(items.length);
  });
});

describe('variants', () => {
  it('collapses colour variants but keeps different RAM/storage', () => {
    const items = [
      item('M17BLACK', {
        title: 'Samsung Galaxy M17 5G Mobile (Sapphire Black, 6GB RAM, 128GB Storage) | 50MP OIS',
      }),
      item('M17SILVR', {
        title: 'Samsung Galaxy M17 5G Mobile (Moonlight Silver, 6GB RAM, 128GB Storage) | 50MP',
      }),
      item('A7P128GB', {
        title: "REDMI A7 Pro 5G (Black, 4GB RAM,128GB Storage) | Segment's Fastest Processor",
      }),
      item('A7P064GB', {
        title: "REDMI A7 Pro 5G (Mist Blue, 4GB RAM, 64GB Storage) | Segment's Fastest Processor",
      }),
      item('NORD8256', { title: 'OnePlus Nord CE6 Lite | 8GB+256GB | Hyper Black | Dimensity 7400' }),
      item('NORD8256', { title: 'OnePlus Nord CE6 Lite | 8GB+256GB | Pitch Black | Dimensity 7400' }),
    ];
    expect(asins(collapseVariants(items))).toEqual(['M17BLACK', 'A7P128GB', 'A7P064GB', 'NORD8256']);
  });

  it('reads RAM/storage in title order', () => {
    expect(specs('Samsung Galaxy F07 (Green, 64 GB) (4 GB RAM)')).toEqual(['64 GB', '4 GB']);
    expect(specs('Motorola Moto G67 Power 5G – Pantone Blue 12GB RAM + 256GB Storage | Up to 1TB')).toEqual([
      '12 GB',
      '256 GB',
      '1 TB',
    ]);
  });
});
