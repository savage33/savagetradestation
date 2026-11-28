import json
import os
import sys

from tradingview_screener import col, crypto


def finite_number(value, default=0.0):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if number == number and abs(number) != float('inf') else default


def precision_for(price):
    if price >= 100:
        return 2
    if price >= 1:
        return 3
    if price >= 0.01:
        return 4
    return 6


def fetch_rows():
    query = (
        crypto()
        .select('close', 'high', 'low', 'volume', 'exchange', '24h_close_change|5', '24h_vol|5')
        .where(col('exchange') == 'BINANCE')
        .order_by('24h_vol|5', ascending=False)
        .limit(1000)
    )
    cookies = {}
    session_id = os.environ.get('TRADINGVIEW_SESSION_ID')
    if session_id:
        cookies['sessionid'] = session_id

    _, frame = query.get_scanner_data(cookies=cookies) if cookies else query.get_scanner_data()
    entries = {'crypto': [], 'futures': []}
    for row in frame.to_dict(orient='records'):
        full_symbol = str(row.get('ticker') or '').upper()
        raw_symbol = full_symbol.split(':')[-1]
        is_perpetual = raw_symbol.endswith('.P')
        market_type = 'futures' if is_perpetual else 'crypto'
        base_symbol = raw_symbol.removesuffix('.P')
        if not full_symbol.startswith('BINANCE:') or not base_symbol.endswith('USDT'):
            continue

        raw_symbol = base_symbol
        price = finite_number(row.get('close'))
        if price <= 0:
            continue
        entries[market_type].append({
            'symbol': f'{raw_symbol}.P' if market_type == 'futures' else raw_symbol,
            'rawSymbol': raw_symbol,
            'label': f'{raw_symbol.removesuffix("USDT")} / USDT{".P" if market_type == "futures" else ""}',
            'marketType': market_type,
            'lastPrice': price,
            'changePercent': finite_number(row.get('24h_close_change|5', row.get('change'))),
            'quoteVolume': finite_number(row.get('24h_vol|5', row.get('volume'))),
            'high24h': finite_number(row.get('high'), price),
            'low24h': finite_number(row.get('low'), price),
            'volume': finite_number(row.get('volume')),
            'precision': precision_for(price),
        })
    return {market_type: rows[:100] for market_type, rows in entries.items()}


def main():
    entries = fetch_rows()
    json.dump({'spot': entries['crypto'], 'futures': entries['futures']}, sys.stdout, separators=(',', ':'))


if __name__ == '__main__':
    main()
