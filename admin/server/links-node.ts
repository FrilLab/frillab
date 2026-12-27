import { lookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { isPrivateAddress, type Probe } from './links';

/** Checks the address the socket actually connects to, which also defeats DNS rebinding. */
const publicLookup: LookupFunction = (hostname, options, callback) =>
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    const refused = addresses.some(({ address }) => isPrivateAddress(address));
    if (refused || !addresses.length) return callback(new Error('REFUSED_ADDRESS'), '', 0);
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });

export const nodeProbe: Probe = (url, method, signal) =>
  new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(
      url,
      { method, signal, lookup: publicLookup, agent: false, headers: { 'user-agent': 'FrilLab-LinkCheck' } },
      (response) => {
        response.destroy();
        resolve({ status: response.statusCode ?? 0, location: response.headers.location ?? null });
      },
    );
    request.on('error', (error) => (error.message === 'REFUSED_ADDRESS' ? resolve(null) : reject(error)));
    request.end();
  });
