// Connection details for the throwaway test database that global-setup.ts starts. The port is deliberately
// different from the dev database (54320) and from the default Postgres port, so tests never touch real data.
export const TEST_DB = {
  user: 'test',
  password: 'test',
  port: 54329,
  name: 'synth_test',
  get url() {
    return `postgres://${this.user}:${this.password}@localhost:${this.port}/${this.name}`;
  },
};
