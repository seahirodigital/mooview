import { handleYahooMarket } from '../../server/yahooMarket.js';

export default async function handler(request: any, response: any) {
  return handleYahooMarket('quotes', request, response);
}
