export interface StartupCheckResult {
  name: string;
  passed: boolean;
  required: boolean;
  error?: string;
}

/** Collect failures so independent checks still appear in the startup report. */
export class StartupChecks {
  readonly results: StartupCheckResult[] = [];

  constructor(private log: (line: string) => void = console.log) {}

  async check<T>(name: string, operation: () => Promise<T> | T, required = true): Promise<T | undefined> {
    try {
      const value = await operation();
      this.results.push({ name, passed: true, required });
      this.log(`${name}: passed`);
      return value;
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 400);
      this.results.push({ name, passed: false, required, error: message });
      this.log(`${name}: failed`);
      this.log(`  ${message}${required ? '' : ' (optional; startup continues)'}`);
      return undefined;
    }
  }

  assertReady(): void {
    const failed = this.results.filter(result => result.required && !result.passed);
    if (failed.length) throw new Error(`Startup checks failed: ${failed.map(result => result.name).join(', ')}`);
  }
}
