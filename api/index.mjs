import state from '../cloud/state.cjs';
import handlers from '../cloud/handler.cjs';
export default { fetch(request) { return handlers.createHandler(state.getRepository())(request); } };
