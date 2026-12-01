'use strict';

const constants = require('./constants');
const devices = require('./devices');
const mapping = require('./mapping');
const map = require('./map');
const shortcuts = require('./shortcuts');
const { MovaCloudClient, hashPassword } = require('./client');

module.exports = {
  ...constants,
  ...devices,
  ...mapping,
  ...map,
  ...shortcuts,
  MovaCloudClient,
  hashPassword,
};
