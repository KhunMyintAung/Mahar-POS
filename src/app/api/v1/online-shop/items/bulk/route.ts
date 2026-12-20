/** The same bulk publish/unpublish as POST /api/v1/online-shop/products/bulk,
 *  under the "items" name: POST { ids, onlineVisible }. One handler, two addresses. */
export { POST } from "../../products/bulk/route";
