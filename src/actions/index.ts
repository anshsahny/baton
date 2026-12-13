// Rovo actions (all GET, shared by the Baton agent, the handoff-planner skill and the MCP server).
// Phase 1 stubs: real implementations arrive in Phase 8. Actions never write (CLAUDE.md); they
// return deep links to the Baton UI for anything that changes data.

interface ActionContext {
  principal?: { accountId: string };
}

const notReady = (action: string) => ({
  status: 'not_ready',
  action,
  message: 'Baton is still being built. This action will return live results in a later version.',
});

const handler = (action: string) => async (_payload: unknown, context: ActionContext) => {
  console.log(JSON.stringify({ event: 'action.stub', action, hasPrincipal: Boolean(context?.principal?.accountId) }));
  return notReady(action);
};

export const getPersonContext = handler('get-person-context');
export const getHandoffPack = handler('get-handoff-pack');
export const suggestSuccessors = handler('suggest-successors');
export const getDecisions = handler('get-decisions');
export const findSinglePointsOfFailure = handler('find-single-points-of-failure');
