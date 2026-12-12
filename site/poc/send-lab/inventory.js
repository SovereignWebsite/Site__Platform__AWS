// Offline projection of GetResources pages and the regional FunctionCount.
// In production the trusted reader must hold the credentials, fix the region and
// lambda:function filter, and follow the continuation tokens itself.
(function (root) {
  'use strict';
  const isName = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);

  function check(condition) {
    if (!condition) throw new Error('Invalid inventory fixture or scope');
  }
  function record(value, fields) {
    check(value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype);
    for (const key of Reflect.ownKeys(value)) {
      check(fields.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
    }
  }

  function project(scope, pages, functionCount) {
    const required = ['account', 'region', 'allowedNames', 'accountId'];
    record(scope, required);
    check(required.every(key => Object.hasOwn(scope, key)));
    const { account, region, allowedNames, accountId } = scope;
    check(['twin-new', 'twin-dev'].includes(account) && ['us-east-1', 'eu-west-1', 'eu-west-2'].includes(region));
    check(typeof accountId === 'string' && /^[0-9]{12}$/.test(accountId));
    check(Array.isArray(allowedNames));
    for (const name of allowedNames) check(isName(name) && !/[0-9]{12}/.test(name));
    check(Number.isSafeInteger(functionCount) && functionCount >= 0 && Array.isArray(pages) && pages.length);

    const prefix = 'arn:aws:lambda:' + region + ':' + accountId + ':function:';
    const tokens = new Set();
    const seen = new Set();
    for (const [index, page] of pages.entries()) {
      record(page, ['ResourceTagMappingList', 'PaginationToken']);
      const token = Object.hasOwn(page, 'PaginationToken') ? page.PaginationToken : '';
      check(typeof token === 'string' && token.trim() === token && !tokens.has(token));
      check((index === pages.length - 1) === (token === ''));
      tokens.add(token);
      check(Object.hasOwn(page, 'ResourceTagMappingList') && Array.isArray(page.ResourceTagMappingList));
      for (const item of page.ResourceTagMappingList) {
        record(item, ['ResourceARN', 'Tags']);
        check(!Object.hasOwn(item, 'Tags') || Array.isArray(item.Tags));
        check(Object.hasOwn(item, 'ResourceARN') && typeof item.ResourceARN === 'string' && item.ResourceARN.startsWith(prefix));
        const name = item.ResourceARN.slice(prefix.length);
        check(isName(name));
        seen.add(name);
      }
    }
    // No ARN, tag, continuation token or unapproved name leaves this boundary.
    // Equal counts are a consistency check, never proof of a stable snapshot.
    const names = Object.freeze([...seen].filter(name => allowedNames.includes(name)).sort());
    return Object.freeze({ account, region, names, matched: seen.size, total: functionCount, complete: seen.size === functionCount });
  }

  function fixture(account, region, hasUser, scenario = 'none') {
    check(typeof region === 'string' && typeof hasUser === 'boolean' && ['none', 'gap'].includes(scenario));
    const accountId = (account === 'twin-dev' ? '1' : '2').repeat(12);
    const name = 'sg-send-user--dev';
    const resources = hasUser ? [{ ResourceARN: 'arn:aws:lambda:' + region + ':' + accountId + ':function:' + name,
      Tags: [{ Key: 'example', Value: 'omitted' }] }] : [];
    return project({ account, region, allowedNames: [name], accountId }, [{ ResourceTagMappingList: resources }],
      resources.length + Number(scenario === 'gap'));
  }

  root.SendInventory = Object.freeze({ project, fixture });
})(globalThis);
