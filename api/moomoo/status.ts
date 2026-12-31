import { handleYahooMarket } from '../../server/yahooMarket.js';

export default async function handler(request: any, response: any) {
  return handleYahooMarket('status', request, response);
}
