import { applyReset } from "../services/vrmsPreferencesStub";
jest.mock("../vrms/api/client", () => ({ vrmsApi: { get: jest.fn(), put: jest.fn() }, vrmsErrorMessage: () => "x" }));
jest.mock("../vrms/push/pushDevice", () => ({ readPushPermission: jest.fn() }));

const type = {
  type: "ticket.sent_back", bell: true, email: false, emailDefault: true,
  push: { value: false, default: true }, customized: true,
};
const view = { types: [type] } as unknown as Parameters<typeof applyReset>[0];

test("a change shows at once; all null puts the defaults back and clears customized", () => {
  expect(applyReset(view, [{ type: "ticket.sent_back", push: true }]).types[0]).toMatchObject({ push: { value: true }, email: false });
  expect(applyReset(view, [{ type: "ticket.sent_back", bell: null, email: null, push: null }]).types[0]).toMatchObject({
    email: true, push: { value: true }, customized: false,
  });
});
