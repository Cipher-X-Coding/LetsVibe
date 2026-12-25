import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CategoryShareConfigurationError, categoryShareBase, categorySharePercentTotal, categoryShareTotalIs100, categoryShareRows, type CategoryShareFigures,
} from '../src/reports/category-shares.js';

const owner = { userId: 'owner', name: 'مالک', role: 'owner' as const };
const member = { userId: 'member', name: 'همکار', role: 'member' as const };
const figures = (changes: Partial<CategoryShareFigures> = {}): CategoryShareFigures => ({
  key: 'آنلاین', name: 'آنلاین', sales: 1_000, costedSales: 800, cost: 300, fee: 50, profit: 450,
  ...changes,
});

describe('payment-group person shares', () => {
  it('uses each person\'s own basis and percentage', () => {
    assert.equal(categorySharePercentTotal([{ percent: 50 }, { percent: 50 }]), 100);
    assert.equal(categoryShareTotalIs100([{ percent: 33.333 }, { percent: 33.333 }, { percent: 33.334 }]), true);
    assert.equal(categoryShareTotalIs100([{ percent: 100.0000000001 }]), false);
    assert.equal(categoryShareBase(figures(), 'sales'), 1_000);
    // ProfitService is after the fee on costed sales; gross profit adds that fee back.
    assert.equal(categoryShareBase(figures(), 'grossProfit'), 500);
    assert.equal(categoryShareBase(figures(), 'netProfit'), 450);

    const rows = categoryShareRows([{
      id: 'store', name: 'شعبه', currency: 'IRT',
      paymentGroups: [{ name: 'آنلاین', shares: [
        { userId: owner.userId, basis: 'sales', percent: 50 },
        { userId: member.userId, basis: 'grossProfit', percent: 50 },
      ] }],
      groups: [figures()],
    }], [owner, member]);
    assert.deepEqual(rows.map((row) => [row.userId, row.basis, row.percent, row.baseAmount, row.amount, row.currency]), [
      ['owner', 'sales', 50, 1_000, 500, 'IRT'],
      ['member', 'grossProfit', 50, 500, 250, 'IRT'],
    ]);
  });

  it('refuses an incomplete or stale split instead of calculating a partial amount', () => {
    const store = {
      id: 'store', paymentGroups: [{ name: 'آنلاین', shares: [
        { userId: owner.userId, basis: 'sales' as const, percent: 60 },
        { userId: member.userId, basis: 'netProfit' as const, percent: 30 },
      ] }], groups: [figures()], currency: 'IRT',
    };
    assert.throws(() => categoryShareRows([store], [owner, member]), CategoryShareConfigurationError);
    const complete = categoryShareRows([{
      ...store,
      paymentGroups: [{ name: 'آنلاین', shares: [{ userId: owner.userId, basis: 'sales' as const, percent: 100 }] }],
    }], [owner]);
    assert.equal(complete.length, 1);
    assert.equal(complete[0]!.userId, 'owner');
    assert.equal(complete[0]!.amount, 1_000);
    assert.throws(() => categoryShareRows([{
      ...store,
      paymentGroups: [{ name: 'آنلاین', shares: [{ userId: 'removed', basis: 'sales' as const, percent: 100 }] }],
    }], [owner, member]), CategoryShareConfigurationError);
  });

  it('keeps store-specific rows separate and can narrow to one group', () => {
    const rows = categoryShareRows([{
      id: 'one', name: 'اول', currency: 'IRT',
      paymentGroups: [{ name: 'آنلاین', shares: [{ userId: owner.userId, basis: 'netProfit', percent: 100 }] }],
      groups: [figures({ profit: 400, fee: 40 })],
    }, {
      id: 'two', name: 'دوم', currency: 'IRR',
      paymentGroups: [{ name: 'آنلاین', shares: [{ userId: member.userId, basis: 'sales', percent: 100 }] }],
      groups: [figures({ key: 'آنلاین', name: 'آنلاین', sales: 2_000, profit: 800, fee: 80 })],
    }], [owner, member], 'آنلاین');
    assert.deepEqual(rows.map((row) => [row.storeId, row.userId, row.amount, row.currency]), [
      ['one', 'owner', 400, 'IRT'], ['two', 'member', 2_000, 'IRR'],
    ]);
  });
});
