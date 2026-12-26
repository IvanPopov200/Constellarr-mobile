// Gives tests setTimeZone(zone): the sandboxed process.env cannot move the clock, so this sets the worker's own.
const { TestEnvironment } = require('jest-expo/src/preset/nativeEnvironment')

module.exports = class TimeZoneEnvironment extends TestEnvironment {
  zone = process.env.TZ

  async setup() {
    await super.setup()
    this.global.setTimeZone = (zone) => {
      process.env.TZ = zone
    }
  }

  async teardown() {
    if (this.zone === undefined) delete process.env.TZ
    else process.env.TZ = this.zone
    await super.teardown()
  }
}
