import React from 'react';
export const name = 'contract-stamp-client';
export const inject = ['slots'];
function Workbench() {
  return <iframe title="合同盖章工作台" src={new URL('contract-stamp/', document.baseURI).href} style={{ width: '100%', height: '100%', minHeight: 480, border: 0, display: 'block' }} />;
}
function Icon({ size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M8 14h8l-1-5a4 4 0 1 0-6 0zM5 14h14v5H5zM4 22h16" /></svg>;
}
export function apply(ctx) {
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'contract-stamp' }, Workbench));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'contract-stamp', order: 35, label: '合同盖章' }, Icon));
}
