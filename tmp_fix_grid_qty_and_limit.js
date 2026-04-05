const fs = require('fs');
function replace(file, from, to, label) {
  let text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (!text.includes(from)) throw new Error(label + ' not found in ' + file);
  text = text.replace(from, to);
  fs.writeFileSync(file, text, 'utf8');
}
replace('backend/scoped-db.js', `                    } else {
                        if (isFuture && expectedQty > 0) {
                            dailyQty = expectedQty;
                            stat = 'AUTO';
                        } else if (!isFuture && expectedQty > 0) {
                            dailyQty = 0;
                            stat = 'MISSED';
                        }
                    }
`, `                    } else if (expectedQty > 0) {
                        dailyQty = expectedQty;
                        stat = isFuture ? 'AUTO' : 'EXPECTED';
                    }
`, 'grid day fallback');
replace('backend/scoped-db.js', `                } else {
                    status = dateStr < todayStr ? 'MISSED' : 'UPCOMING';
                }
`, `                } else {
                    status = dateStr < todayStr ? 'EXPECTED' : 'UPCOMING';
                }
`, 'detail day fallback');
replace('frontend/public/js/pages/mastersheet/state.js', `            pageSize: 250,`, `            pageSize: 2000,`, 'state pageSize');
replace('frontend/public/mastersheet.html', `                page: 1, pageSize: 250, gridData: null, role: null, gridParticularFilter: '', gridAreaFilter: '', gridDeliveryBoyFilter: '', gridMarketingBoyFilter: '', gridParticularSort: '', gridBillingSort: '', gridHideZeroBlankBilling: false,`, `                page: 1, pageSize: 2000, gridData: null, role: null, gridParticularFilter: '', gridAreaFilter: '', gridDeliveryBoyFilter: '', gridMarketingBoyFilter: '', gridParticularSort: '', gridBillingSort: '', gridHideZeroBlankBilling: false,`, 'inline state pageSize');
replace('frontend/public/mastersheet.html', `                    : (_s.pageSize || 250)
            );
            const normalized = Number.isFinite(raw) ? Math.round(raw) : 250;
            return Math.min(Math.max(normalized, 50), 500);
`, `                    : (_s.pageSize || 2000)
            );
            const normalized = Number.isFinite(raw) ? Math.round(raw) : 2000;
            return Math.min(Math.max(normalized, 100), 5000);
`, 'resolveGridChunkSize');
replace('frontend/public/mastersheet.html', `                    else if (status === 'UPCOMING' || status === 'AUTO') upcomingCount += 1;
`, `                    else if (status === 'UPCOMING' || status === 'AUTO' || status === 'EXPECTED') upcomingCount += 1;
`, 'calendar expected count');
