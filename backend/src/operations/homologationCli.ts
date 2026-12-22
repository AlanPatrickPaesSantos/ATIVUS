import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';

export interface MongooseSettingsTarget {
  set(name: 'autoIndex' | 'autoCreate', value: boolean): unknown;
}

export function configureHomologationMongoose(target: MongooseSettingsTarget = mongoose): void {
  target.set('autoIndex', false);
  target.set('autoCreate', false);
}

export function sanitizeHomologationError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  return message
    .replace(/mongodb(?:\+srv)?:\/\/[^\s'"`]+/gi, '[URI omitida]')
    .replace(/([?&](?:password|passwd|pwd|token|secret)=)[^&\s]+/gi, '$1[omitido]');
}

export async function runHomologationProcess(argv: string[]): Promise<void> {
  configureHomologationMongoose();
  const { runHomologationCli } = await import('./homologation.js');
  await runHomologationCli(argv);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  runHomologationProcess(process.argv.slice(2)).catch((error: unknown) => {
    console.error('Falha ao executar o comando de homologação:', sanitizeHomologationError(error));
    process.exitCode = 1;
  });
}
