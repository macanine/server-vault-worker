import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maskIpAddresses } from '../web/src/privacy.ts';

test('masks IPv4 hosts, including addresses in notes and URLs', () => {
  assert.equal(maskIpAddresses('192.0.2.41'), '192.0.•••.•••');
  assert.equal(maskIpAddresses('https://192.0.2.41:8443/'), 'https://192.0.•••.•••:8443/');
  assert.equal(maskIpAddresses('192.0.2.41 / 198.51.100.12.'), '192.0.•••.••• / 198.51.•••.•••.');
});

test('masks IPv6 literals, compressed addresses and IPv4-mapped addresses', () => {
  assert.equal(maskIpAddresses('[2001:db8:23::7]:22'), '[2001:db8:••••:…]:22');
  assert.equal(maskIpAddresses('备用地址:2001:db8::42。'), '备用地址:2001:db8:••••:…。');
  assert.equal(maskIpAddresses('IPv6: 2001:db8::8 和 ::1'), 'IPv6: 2001:db8:••••:… 和 ••••:…');
  assert.equal(maskIpAddresses('::ffff:192.0.2.1'), '••••:…');
});

test('keeps ordinary hostnames, timestamps and version strings readable', () => {
  const text = 'SSH 到 dev.example.test，时间 10:47:51，版本 v1.2.3.4';
  assert.equal(maskIpAddresses(text), text);
});
