'use strict';

const assert = require('assert');
const { MovaCloudClient } = require('../lib/mova/client');
const {
  mapDeviceStatusToHomey,
  mapHomeyWaterLevel,
  mapWetnessLevel,
} = require('../lib/mova/mapping');
const {
  MIOT_PROPERTIES,
  WATER_LEVEL,
  WETNESS_LEVEL,
  statusPropertyKeysForModel,
} = require('../lib/mova/constants');

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      console.log(`ok  ${name}`);
    })
    .catch((error) => {
      console.error(`fail  ${name}`);
      throw error;
    });
}

function makeClient() {
  const client = new MovaCloudClient({ username: 'user', password: 'pass' });
  client.setSession({
    accessToken: 'token',
    expiresAt: Date.now() + 60 * 60 * 1000,
  });
  return client;
}

function statusBatch(overrides = {}) {
  const values = {
    '2-1': 2,
    '2-2': 0,
    '3-1': 80,
    '3-2': 1,
    '4-1': 6,
    '4-2': 0,
    '4-3': 0,
    '4-4': 1,
    '4-5': 2,
    '4-6': 1,
    '4-7': 0,
    '4-23': 2,
    ...overrides,
  };
  return Object.entries(values).map(([key, value]) => {
    const [siid, piid] = key.split('-').map(Number);
    return { siid, piid, code: 0, value };
  });
}

function isWetnessRead(params) {
  return Array.isArray(params)
    && params.length === 1
    && params[0]
    && params[0].siid === MIOT_PROPERTIES.wetnessLevel.siid
    && params[0].piid === MIOT_PROPERTIES.wetnessLevel.piid;
}

async function run() {
  await test('wetness buckets match the write scale', () => {
    assert.strictEqual(mapWetnessLevel(5), 'low');
    assert.strictEqual(mapWetnessLevel(1), 'low');
    assert.strictEqual(mapWetnessLevel(16), 'medium');
    assert.strictEqual(mapWetnessLevel(20), 'medium');
    assert.strictEqual(mapWetnessLevel(27), 'high');
    assert.strictEqual(mapWetnessLevel(32), 'high');
  });

  await test('picker does not snap back when frozen waterFlow disagrees with wetness', () => {
    const mapped = mapDeviceStatusToHomey({
      waterFlow: WATER_LEVEL.medium,
      wetnessLevel: WETNESS_LEVEL.high,
    });
    assert.strictEqual(mapped.waterLevel, 'high');
    assert.strictEqual(mapHomeyWaterLevel({
      waterFlow: WATER_LEVEL.low,
      wetnessLevel: WETNESS_LEVEL.medium,
    }), 'medium');
  });

  await test('device without wetness still maps Homey water from waterFlow', () => {
    const mapped = mapDeviceStatusToHomey({ waterFlow: WATER_LEVEL.high });
    assert.strictEqual(mapped.waterLevel, 'high');
    assert.strictEqual(mapHomeyWaterLevel({ waterFlow: WATER_LEVEL.low }), 'low');
  });

  await test('shared poll lists do not request 28-1', () => {
    assert.ok(!statusPropertyKeysForModel('mova.vacuum.r9540').includes('wetnessLevel'));
    assert.ok(!statusPropertyKeysForModel('dreame.vacuum.p2009').includes('wetnessLevel'));
  });

  await test('wetness device writes 5/16/27 and reads wetness back', async () => {
    const client = makeClient();
    const writes = [];
    let wetness = WETNESS_LEVEL.medium;
    client.sendCommand = async (_did, method, params) => {
      if (method === 'get_properties' && isWetnessRead(params)) {
        return [{ siid: 28, piid: 1, code: 0, value: wetness }];
      }
      if (method === 'get_properties') {
        return statusBatch({ '4-5': WATER_LEVEL.medium });
      }
      if (method === 'set_properties') {
        writes.push(params[0]);
        if (params[0].siid === 28 && params[0].piid === 1) {
          wetness = params[0].value;
        }
        return [{ code: 0 }];
      }
      throw new Error(`unexpected ${method}`);
    };

    const before = await client.getProperties('wet-1');
    assert.strictEqual(before.wetnessLevel, 16);
    assert.strictEqual(mapDeviceStatusToHomey(before).waterLevel, 'medium');

    await client.setWaterLevel('wet-1', 'high');
    assert.deepStrictEqual(writes[0], { siid: 28, piid: 1, value: 27 });

    const after = await client.getProperties('wet-1');
    assert.strictEqual(after.wetnessLevel, 27);
    assert.strictEqual(after.waterFlow, 2);
    assert.strictEqual(mapDeviceStatusToHomey(after).waterLevel, 'high');
  });

  await test('device without 28-1 still writes waterFlow 1/2/3', async () => {
    const client = makeClient();
    client.setDeviceContext('dry-1', { model: 'dreame.vacuum.p2009' });
    const writes = [];
    const polls = [];
    client.sendCommand = async (_did, method, params) => {
      if (method === 'get_properties') {
        polls.push(params);
        if (isWetnessRead(params)) {
          return [{ siid: 28, piid: 1, code: -1 }];
        }
        assert.ok(!params.some((prop) => prop.siid === 28 && prop.piid === 1));
        return statusBatch({ '4-5': WATER_LEVEL.low });
      }
      if (method === 'set_properties') {
        writes.push(params[0]);
        return [{ code: 0 }];
      }
      throw new Error(`unexpected ${method}`);
    };

    const status = await client.getProperties('dry-1');
    assert.strictEqual(status.wetnessLevel, undefined);
    assert.strictEqual(mapDeviceStatusToHomey(status).waterLevel, 'low');

    await client.setWaterLevel('dry-1', 'high');
    assert.deepStrictEqual(writes[0], { siid: 4, piid: 5, value: 3 });
    assert.ok(polls.some((params) => isWetnessRead(params)));
  });

  await test('failed or missing wetness probe falls back to waterFlow', async () => {
    const client = makeClient();
    const writes = [];
    client.sendCommand = async (_did, method, params) => {
      if (method === 'get_properties' && isWetnessRead(params)) {
        throw new Error('MOVAhome command get_properties failed: code=80001');
      }
      if (method === 'get_properties') {
        return statusBatch({ '4-5': WATER_LEVEL.medium });
      }
      if (method === 'set_properties') {
        writes.push(params[0]);
        return [{ code: 0 }];
      }
      throw new Error(`unexpected ${method}`);
    };

    const status = await client.getProperties('flaky-1');
    assert.strictEqual(status.wetnessLevel, undefined);
    assert.strictEqual(status.waterFlow, 2);
    assert.strictEqual(mapDeviceStatusToHomey(status).waterLevel, 'medium');

    await client.setWaterLevel('flaky-1', 'low');
    assert.deepStrictEqual(writes[0], { siid: 4, piid: 5, value: 1 });
  });

  await test('later missing 28-1 does not forget a confirmed wetness device', async () => {
    const client = makeClient();
    const writes = [];
    let probe = 'good-27';
    client.sendCommand = async (_did, method, params) => {
      if (method === 'get_properties' && isWetnessRead(params)) {
        if (probe === 'missing') {
          return [{ siid: 28, piid: 1, code: -1 }];
        }
        return [{ siid: 28, piid: 1, code: 0, value: probe === 'good-16' ? 16 : 27 }];
      }
      if (method === 'get_properties') {
        return statusBatch({ '4-5': WATER_LEVEL.medium });
      }
      if (method === 'set_properties') {
        writes.push(params[0]);
        return [{ code: 0 }];
      }
      throw new Error(`unexpected ${method}`);
    };

    const first = await client.getProperties('wet-keep');
    assert.strictEqual(first.wetnessLevel, 27);
    assert.strictEqual(mapDeviceStatusToHomey(first).waterLevel, 'high');

    probe = 'missing';
    const missing = await client.getProperties('wet-keep');
    assert.strictEqual(missing.wetnessLevel, 27);
    assert.strictEqual(missing.waterFlow, 2);
    assert.strictEqual(mapDeviceStatusToHomey(missing).waterLevel, 'high');

    probe = 'good-16';
    const again = await client.getProperties('wet-keep');
    assert.strictEqual(again.wetnessLevel, 16);
    assert.strictEqual(mapDeviceStatusToHomey(again).waterLevel, 'medium');

    await client.setWaterLevel('wet-keep', 'high');
    assert.deepStrictEqual(writes[0], { siid: 28, piid: 1, value: 27 });
  });

  await test('thrown probe after confirmed wetness keeps last wetness for the picker', async () => {
    const client = makeClient();
    const writes = [];
    let probeThrows = false;
    client.sendCommand = async (_did, method, params) => {
      if (method === 'get_properties' && isWetnessRead(params)) {
        if (probeThrows) {
          throw new Error('MOVAhome command get_properties failed: code=80001');
        }
        return [{ siid: 28, piid: 1, code: 0, value: 27 }];
      }
      if (method === 'get_properties') {
        return statusBatch({ '4-5': WATER_LEVEL.medium });
      }
      if (method === 'set_properties') {
        writes.push(params[0]);
        return [{ code: 0 }];
      }
      throw new Error(`unexpected ${method}`);
    };

    const first = await client.getProperties('wet-throw');
    assert.strictEqual(mapDeviceStatusToHomey(first).waterLevel, 'high');

    probeThrows = true;
    const afterThrow = await client.getProperties('wet-throw');
    assert.strictEqual(afterThrow.wetnessLevel, 27);
    assert.strictEqual(afterThrow.waterFlow, 2);
    assert.strictEqual(mapDeviceStatusToHomey(afterThrow).waterLevel, 'high');

    await client.setWaterLevel('wet-throw', 'low');
    assert.deepStrictEqual(writes[0], { siid: 28, piid: 1, value: 5 });
  });

  await test('room-clean still sends water 1/2/3', async () => {
    const client = makeClient();
    const actions = [];
    client.getProperties = async () => ({
      autoMountMop: 0,
      rawCleaningMode: 2,
      cleaningMode: 2,
      wetnessLevel: 27,
      waterFlow: 2,
    });
    client.setCleaningMode = async () => ({});
    client.sendAction = async (_did, action, input) => {
      actions.push({ action, input });
      return {};
    };

    await client.startRoomClean('wet-1', [3], {
      suction: 1,
      water: WATER_LEVEL.high,
      kind: 'mop',
    });
    const payload = JSON.parse(actions[0].input[1].value);
    assert.deepStrictEqual(payload.selects[0], [3, 1, 1, 3, 1]);
    assert.notStrictEqual(payload.selects[0][3], WETNESS_LEVEL.high);
  });

  console.log('wetness tests passed');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
