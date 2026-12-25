'use strict';

const assert = require('assert');
const {
  emptyCleaningSession,
  advanceCleaningSession,
  markCleaningSessionCancelled,
  isCleaningJobInProgress,
} = require('../lib/mova/cleaning-session');

function snap(overrides = {}) {
  return {
    state: 2,
    status: 2,
    chargingState: 2,
    taskStatus: 1,
    errorCode: 0,
    ...overrides,
  };
}

function runTrace(steps, { start } = {}) {
  let session = start || emptyCleaningSession();
  const events = [];
  for (const step of steps) {
    const options = {};
    if (step.boot) {
      options.boot = true;
    }
    if (step.userCancel) {
      options.userCancel = true;
    }
    const result = advanceCleaningSession(session, step.snapshot || {}, options);
    session = result.state;
    events.push({
      started: result.started,
      finished: result.finished,
      cancelled: result.cancelled,
      inProgress: result.inProgress,
    });
  }
  return { session, events };
}

function finishes(events) {
  return events.filter((event) => event.finished).length;
}

function test(name, fn) {
  try {
    fn();
    console.log(`ok  ${name}`);
  } catch (error) {
    console.error(`fail  ${name}`);
    throw error;
  }
}

test('normal finish fires once when the robot is back at the dock', () => {
  const { events, session } = runTrace([
    { boot: true, snapshot: snap({ state: 6, status: 6, chargingState: 1, taskStatus: 0 }) },
    { snapshot: snap({ taskStatus: 1, status: 2, state: 1, chargingState: 2 }) },
    { snapshot: snap({ taskStatus: 1, status: 3, state: 5, chargingState: 5 }) },
    { snapshot: snap({ taskStatus: 0, status: 3, state: 5, chargingState: 5 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 104, state: 8, chargingState: 3 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(events[0].finished, false);
  assert.strictEqual(events[1].started, true);
  assert.strictEqual(events[1].inProgress, true);
  assert.strictEqual(events[3].inProgress, true);
  assert.strictEqual(events[3].finished, false);
  assert.strictEqual(events[4].finished, true);
  assert.strictEqual(finishes(events), 1);
  assert.strictEqual(isCleaningJobInProgress(session), false);
});

test('mid-job recharge keeps the session open and does not fire', () => {
  const { events } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 1, status: 18, state: 1 }) },
    { snapshot: snap({ taskStatus: 1, status: 6, state: 6, chargingState: 1 }) },
    { snapshot: snap({ taskStatus: 1, status: 18, state: 1, chargingState: 2 }) },
    { snapshot: snap({ taskStatus: 0, status: 3, state: 5, chargingState: 5 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(events[1].inProgress, true);
  assert.strictEqual(events[1].finished, false);
  assert.strictEqual(events[2].inProgress, true);
  assert.strictEqual(finishes(events), 1);
  assert.strictEqual(events[4].finished, true);
});

test('mid-job mop wash, including wash-paused 31, does not fire', () => {
  const { events } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 3, status: 18, state: 1 }) },
    { snapshot: snap({ taskStatus: 31, status: 105, state: 9, chargingState: 1 }) },
    { snapshot: snap({ taskStatus: 3, status: 18, state: 1, chargingState: 2 }) },
    { snapshot: snap({ taskStatus: 0, status: 110, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(events[1].inProgress, true);
  assert.strictEqual(events[1].finished, false);
  assert.strictEqual(events[2].inProgress, true);
  assert.strictEqual(events[3].finished, true);
});

test('pause keeps the job in progress and does not fire', () => {
  const { events } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 1, status: 2, state: 1 }) },
    { snapshot: snap({ taskStatus: 6, status: 1, state: 3 }) },
    { snapshot: snap({ taskStatus: 1, status: 2, state: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(events[1].inProgress, true);
  assert.strictEqual(events[1].finished, false);
  assert.strictEqual(events[3].finished, true);
});

test('Homey user stop ends the session and does not fire after docking', () => {
  let session = emptyCleaningSession();
  session = advanceCleaningSession(session, snap({ taskStatus: 0, status: 6, chargingState: 1 }), { boot: true }).state;
  let result = advanceCleaningSession(session, snap({ taskStatus: 1, status: 2, state: 1 }));
  session = result.state;
  assert.strictEqual(result.inProgress, true);

  session = markCleaningSessionCancelled(session);
  assert.strictEqual(isCleaningJobInProgress(session), false);

  result = advanceCleaningSession(session, snap({ taskStatus: 0, status: 3, state: 5, chargingState: 5 }));
  session = result.state;
  assert.strictEqual(result.finished, false);
  assert.strictEqual(result.inProgress, false);

  result = advanceCleaningSession(session, snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }));
  assert.strictEqual(result.finished, false);
  assert.strictEqual(result.inProgress, false);
});

test('stop on the floor with task 0 does not fire', () => {
  const { events } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 1, status: 2, state: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 1, state: 3, chargingState: 2 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(events[1].cancelled, true);
  assert.strictEqual(events[1].inProgress, false);
  assert.strictEqual(finishes(events), 0);
});

test('error during a job does not fire Cleaning finished', () => {
  const { events } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 1, status: 2, state: 1 }) },
    { snapshot: snap({ taskStatus: 1, status: 12, state: 4, errorCode: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 12, state: 4, chargingState: 2 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(events[1].inProgress, true);
  assert.strictEqual(events[1].finished, false);
  assert.strictEqual(finishes(events), 0);
});

test('app restart while idle with task 0 does not fire', () => {
  const { events, session } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 104, state: 8, chargingState: 3 }) },
  ]);
  assert.strictEqual(events[0].finished, false);
  assert.strictEqual(events[0].started, false);
  assert.strictEqual(events[0].inProgress, false);
  assert.strictEqual(finishes(events), 0);
  assert.strictEqual(isCleaningJobInProgress(session), false);
});

test('app restart with a stored open session still idle at the dock does not fire', () => {
  const stored = {
    open: true,
    sawCleaning: true,
    finishArmed: true,
    userCancel: false,
    interrupted: false,
    bootstrapped: true,
  };
  const { events } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ], { start: stored });
  assert.strictEqual(events[0].finished, false);
  assert.strictEqual(events[0].inProgress, false);
});

test('app restart while a cleaning task is active resumes without a new start', () => {
  const { events } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 1, status: 18, state: 1 }) },
    { snapshot: snap({ taskStatus: 1, status: 6, state: 6, chargingState: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(events[0].started, false);
  assert.strictEqual(events[0].inProgress, true);
  assert.strictEqual(events[1].finished, false);
  assert.strictEqual(events[2].finished, true);
});

test('two jobs in a row each fire once', () => {
  const { events } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 0, status: 6, chargingState: 1, state: 6 }) },
    { snapshot: snap({ taskStatus: 1, status: 2, state: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 104, state: 8, chargingState: 3 }) },
    { snapshot: snap({ taskStatus: 2, status: 19, state: 1, chargingState: 2 }) },
    { snapshot: snap({ taskStatus: 0, status: 3, state: 5, chargingState: 5 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(events[2].finished, true);
  assert.strictEqual(events[3].finished, false);
  assert.strictEqual(events[4].started, true);
  assert.strictEqual(events[4].inProgress, true);
  assert.strictEqual(events[6].finished, true);
  assert.strictEqual(finishes(events), 2);
});

test('fast mapping and station work do not start a cleaning session', () => {
  const mapping = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 5, status: 21, state: 11 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(mapping.events[0].inProgress, false);
  assert.strictEqual(finishes(mapping.events), 0);

  const station = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 27, status: 114, state: 9, chargingState: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(station.events[0].inProgress, false);
  assert.strictEqual(finishes(station.events), 0);
});

test('a new job after Homey cancel can start before a task-0 poll', () => {
  let session = emptyCleaningSession();
  session = advanceCleaningSession(session, snap({
    taskStatus: 0, status: 6, state: 6, chargingState: 1,
  }), { boot: true }).state;
  let result = advanceCleaningSession(session, snap({ taskStatus: 1, status: 2, state: 1 }));
  session = result.state;
  assert.strictEqual(result.inProgress, true);

  session = markCleaningSessionCancelled(session);
  result = advanceCleaningSession(session, snap({ taskStatus: 6, status: 1, state: 3 }));
  session = result.state;
  assert.strictEqual(result.inProgress, false);
  assert.strictEqual(result.finished, false);

  result = advanceCleaningSession(session, snap({ taskStatus: 1, status: 2, state: 1 }));
  session = result.state;
  assert.strictEqual(result.started, true);
  assert.strictEqual(result.inProgress, true);

  result = advanceCleaningSession(session, snap({
    taskStatus: 0, status: 6, state: 6, chargingState: 1,
  }));
  assert.strictEqual(result.finished, true);
});

test('MOVA Idle on the floor with task 0 does not fire Cleaning finished', () => {
  const byState = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 1, status: 2, state: 2 }) },
    { snapshot: snap({ taskStatus: 0, status: 1, state: 0, chargingState: 2 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(byState.events[1].finished, false);
  assert.strictEqual(byState.events[1].cancelled, true);
  assert.strictEqual(finishes(byState.events), 0);

  const byStatus = runTrace([
    { boot: true, snapshot: snap({ taskStatus: 1, status: 2, state: 1 }) },
    { snapshot: snap({ taskStatus: 0, status: 0, state: 3, chargingState: 2 }) },
    { snapshot: snap({ taskStatus: 0, status: 6, state: 6, chargingState: 1 }) },
  ]);
  assert.strictEqual(byStatus.events[1].finished, false);
  assert.strictEqual(byStatus.events[1].cancelled, true);
  assert.strictEqual(finishes(byStatus.events), 0);
});

test('missing task status does not start or finish a session', () => {
  const { events } = runTrace([
    { boot: true, snapshot: snap({ taskStatus: undefined, status: 6, chargingState: 1, state: 6 }) },
    { snapshot: snap({ taskStatus: undefined, status: 2, state: 1 }) },
  ]);
  assert.strictEqual(events[0].inProgress, false);
  assert.strictEqual(events[1].started, false);
  assert.strictEqual(finishes(events), 0);
});

console.log('cleaning-session tests passed');
