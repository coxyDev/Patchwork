export const TEST_DB = {
  user: 'test',
  password: 'test',
  port: 54329,
  name: 'synth_test',
  get url() {
    return `postgres://${this.user}:${this.password}@localhost:${this.port}/${this.name}`;
  },
};
