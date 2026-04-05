const { generateDeliveriesForDate } = require('./backend/generation');

async function generate() {
    try {
        const today = new Date().toISOString().slice(0, 10);
        console.log('Generating deliveries for', today);
        const result = generateDeliveriesForDate(today);
        console.log('Generated', result, 'deliveries');
    } catch (e) {
        console.error('Error:', e.message);
    }
}

generate();