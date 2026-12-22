import { describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { configureHomologationMongoose, sanitizeHomologationError } from './homologationCli.js';

describe('homologation CLI safety entrypoint', () => {
  it('disables automatic collection and index creation on the supplied Mongoose target', () => {
    const target = { set: vi.fn() };

    configureHomologationMongoose(target);

    expect(target.set).toHaveBeenNthCalledWith(1, 'autoIndex', false);
    expect(target.set).toHaveBeenNthCalledWith(2, 'autoCreate', false);
  });

  it('sanitizes connection strings while preserving a safe error category', () => {
    const message = sanitizeHomologationError(new Error(
      'MongoParseError: mongodb+srv://user:secret@cluster.example/ativus?token=abc',
    ));

    expect(message).toContain('MongoParseError');
    expect(message).not.toContain('user');
    expect(message).not.toContain('secret');
    expect(message).not.toContain('cluster.example');
    expect(message).not.toContain('abc');
    expect(message).toContain('[URI omitida]');
  });

  it('configures Mongoose before dynamically loading model modules', async () => {
    const source = await readFile(new URL('./homologationCli.ts', import.meta.url), 'utf8');
    const configurePosition = source.indexOf('configureHomologationMongoose();');
    const importPosition = source.indexOf("await import('./homologation.js')");

    expect(configurePosition).toBeGreaterThanOrEqual(0);
    expect(importPosition).toBeGreaterThan(configurePosition);
  });
});
