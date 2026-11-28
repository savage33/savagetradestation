import json
import sys
from http.server import BaseHTTPRequestHandler

from scripts.tv_screener_feed import fetch_rows


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            entries = fetch_rows()
            payload = {
                'source': 'tradingview_screener',
                'cached': False,
                'spot': entries['crypto'],
                'futures': entries['futures'],
            }
            response = json.dumps(payload, separators=(',', ':')).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 's-maxage=60, stale-while-revalidate=30')
            self.end_headers()
            self.wfile.write(response)
        except Exception as error:
            print(f'TradingView screener request failed: {error}', file=sys.stderr)
            response = json.dumps({'error': 'TradingView screener unavailable.'}).encode('utf-8')
            self.send_response(502)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.end_headers()
            self.wfile.write(response)
