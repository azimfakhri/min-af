import { describe, expect, it } from 'vitest';
import { installHelp } from '../../src/lib/install';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; rv:130.0) Gecko/20100101 Firefox/130.0',
  firefoxAndroid: 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0',
};

describe('installHelp', () => {
  it('walks iPhones through Add to Home Screen', () => {
    expect(installHelp(UA.iphone).steps.join(' ')).toMatch(/Add to Home Screen/);
  });
  it('treats an iPad reporting a Mac user agent as iOS', () => {
    expect(installHelp(UA.mac, 5).steps.join(' ')).toMatch(/Add to Home Screen/);
  });
  it('sends Safari on a Mac to Add to Dock', () => {
    expect(installHelp(UA.mac, 0).steps.join(' ')).toMatch(/Add to Dock/);
  });
  it('uses the menu in Chrome and on Android', () => {
    expect(installHelp(UA.chrome).steps.join(' ')).toMatch(/Install MinAF/);
    expect(installHelp(UA.chromeAndroid).steps.join(' ')).toMatch(/Install app/);
    expect(installHelp(UA.firefoxAndroid).steps.join(' ')).toMatch(/Install/);
  });
  it('gives a browser it does not know a general hint', () => {
    expect(installHelp('Something else').note).toMatch(/Add to Home Screen/);
  });
  it('says plainly when installing is not possible', () => {
    const help = installHelp(UA.firefox);
    expect(help.steps).toEqual([]);
    expect(help.note).toMatch(/can't install/);
    expect(help.note).not.toMatch(/offline/);
  });
});
