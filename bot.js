const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const geolib = require('geolib');
const levenshtein = require('fast-levenshtein');
const util = require('util');

// ================================================================= //
// --- НАСТРОЙКИ ---
// ================================================================= //
const TOKEN = '7976277994:AAFOmpAk4pdD85U9kvhmI-lLhtziCyfGTUY';
const ADMIN_CHAT_ID = '5309814540';
const SUPPORT_PHONE = '+998914906787'; // ВАШ НОМЕР ТЕЛЕФОНА
const SUPPORT_USERNAME = '@Mukhammadyusuf6787'; // ВАШ ЮЗЕРНЕЙМ В ТЕЛЕГРАМ


const ADMIN_BTN_NEW = '🆕 Yangi buyurtmalar';
const ADMIN_BTN_ASSEMBLING = '🛠 Yig\'ilayotganlar';
const ADMIN_BTN_COMPLETED = '✅ Bajarilganlar';
const ADMIN_BTN_PRODUCTS = '📦 Mahsulotlar';

const ORDERS_FILE_PATH = 'orders.json';
const PRODUCTS_FILE_PATH = 'products.json';

const MIN_ORDER_AMOUNT = 50000;
const DELIVERY_PRICE = 5000;
const FREE_DELIVERY_THRESHOLD = 100000;
const MAX_DELIVERY_RADIUS_KM = 2.5;

const SHOP_COORDINATES = { latitude: 40.764535, longitude: 72.282204 };
let db = JSON.parse(fs.readFileSync(PRODUCTS_FILE_PATH, 'utf8'));

// ================================================================= //
// --- ИНИЦИАЛИЗАЦИЯ БОТА И ХРАНИЛИЩ ---
// ================================================================= //
const bot = new TelegramBot(TOKEN, { polling: true });
const userCarts = {};
const userStates = {};

console.log('"One Mart" (v.Final with Full Admin) ishga tushirildi...');

// ================================================================= //
// --- ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ---
// ================================================================= //
const readOrders = () => { if (!fs.existsSync(ORDERS_FILE_PATH)) return []; try { const fileContent = fs.readFileSync(ORDERS_FILE_PATH, 'utf8'); return fileContent ? JSON.parse(fileContent) : []; } catch (e) { console.error('Ошибка чтения orders.json:', e); return []; } };
const writeOrders = (orders) => { fs.writeFileSync(ORDERS_FILE_PATH, JSON.stringify(orders, null, 2)); };
const getStatusText = (status) => { const statuses = { new: 'Yangi', assembling: 'Yig\'ilmoqda', ready: 'Tayyor', delivering: 'Yetkazilmoqda', completed: 'Yetkazib berildi', cancelled: 'Bekor qilindi' }; return statuses[status] || status; };
const findProductById = (productId) => db.products.find(p => p.id === productId);

function saveDb() {
    fs.writeFileSync(PRODUCTS_FILE_PATH, JSON.stringify(db, null, 2));
    db = JSON.parse(fs.readFileSync(PRODUCTS_FILE_PATH, 'utf8'));
}

function saveOrderToJson(chatId, cart, state) {
    const orders = readOrders();
    const lastOrder = orders.length > 0 ? orders[orders.length - 1] : null;
    const newOrderNumber = lastOrder && lastOrder.order_number ? lastOrder.order_number + 1 : 1001;
    const newOrderId = Date.now();
    const newOrder = { order_id: newOrderId, order_number: newOrderNumber, date: new Date().toISOString(), customer_chat_id: chatId, customer_phone: state.phone, cart: cart, delivery_cost: state.deliveryCost, total: state.total, location: state.location, status: 'new', comment: state.comment || null };
    orders.push(newOrder);
    writeOrders(orders);
    return { newOrderId, newOrderNumber };
}

function showCart(chatId, messageId) {
    const cart = userCarts[chatId];
    if (!cart || cart.length === 0) { const emptyText = 'Sizning savatingiz bo\'sh.'; if (messageId) { bot.editMessageText(emptyText, { chat_id: chatId, message_id: messageId, reply_markup: {inline_keyboard: []} }).catch(()=>{}); } else { bot.sendMessage(chatId, emptyText); } return; }
    let messageText = '🛒 Sizning savatingiz:\n\n'; let total = 0;
    const cartKeyboard = [];
    cart.forEach(item => { if (item.type === 'by_amount') { total += item.price; cartKeyboard.push([ { text: `▪️ ${item.name}`, callback_data: 'ignore' }, { text: '❌', callback_data: `cart_del_${item.id}` } ]); } else { const itemTotal = item.price * item.quantity; total += itemTotal; cartKeyboard.push([ { text: `▪️ ${item.name}`, callback_data: `ignore_${item.id}` }, { text: '➖', callback_data: `cart_decr_${item.id}` }, { text: `${item.quantity} dona`, callback_data: `ignore_${item.id}` }, { text: '➕', callback_data: `cart_incr_${item.id}` }, { text: '❌', callback_data: `cart_del_${item.id}` } ]); } });
    messageText += `\nJami: ${total.toLocaleString('uz-UZ')} so'm`;
    cartKeyboard.push( [{ text: "✍️ Izoh qoldirish", callback_data: 'leave_comment'}] );
    cartKeyboard.push( [{ text: "🧹 Savatni tozalash", callback_data: 'clear_cart' }], [{ text: "✅ Buyurtmani rasmiylashtirish", callback_data: 'checkout' }] );
    if (messageId) { bot.editMessageText(messageText, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: cartKeyboard } }).catch(() => {}); }
    else { bot.sendMessage(chatId, messageText, { reply_markup: { inline_keyboard: cartKeyboard } }); }
}

function showCategories(chatId, messageId) { const categoryButtons = db.categories.map(category => ([{ text: category.name, callback_data: 'category_' + category.id }])); const text = 'Kategoriyani tanlang:'; if (messageId) { bot.editMessageText(text, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: categoryButtons } }).catch(() => {}); } else { bot.sendMessage(chatId, text, { reply_markup: { inline_keyboard: categoryButtons } }); } }

function showProductsByCategory(chatId, categoryId, messageId) {
    const productsInCategory = db.products.filter(p => p.category === categoryId);
    const backButton = [[{ text: '⬅️ Kategoriyalarga qaytish', callback_data: 'back_to_categories' }]];
    if (productsInCategory.length === 0) { const text = 'Bu kategoriyada hozircha mahsulotlar yo\'q.'; if (messageId) { bot.editMessageText(text, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: backButton } }).catch(()=>{}); } else { bot.sendMessage(chatId, text, { reply_markup: { inline_keyboard: backButton } }); } return; }
    const productButtons = productsInCategory.map(product => ([{ text: `${product.name} - ${product.price > 0 ? product.price.toLocaleString('uz-UZ') + ' so\'m' : (product.price_per_kg ? product.price_per_kg.toLocaleString('uz-UZ') + ' so\'m/kg' : 'Narxi so\'rov bo\'yicha')}`, callback_data: `product_${product.id}` }]));
    productButtons.push(backButton[0]);
    const text = 'Mahsulotni tanlang:';
    if (messageId) { bot.editMessageText(text, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: productButtons } }).catch(() => {}); } else { bot.sendMessage(chatId, text, { reply_markup: { inline_keyboard: productButtons } }); }
}

function getQuantityKeyboard(product, quantity) { return { inline_keyboard: [ [{ text: '➖', callback_data: `decrease_${product.id}_${quantity}` }, { text: `${quantity}`, callback_data: 'ignore' }, { text: '➕', callback_data: `increase_${product.id}_${quantity}` }], [{ text: `Savatga qo'shish (${(product.price * quantity).toLocaleString('uz-UZ')} so'm)`, callback_data: `addToCart_${product.id}_${quantity}` }], [{ text: '⬅️ Mahsulotlarga qaytish', callback_data: 'category_' + product.category }] ] }; }

function showQuantitySelector(chatId, product, quantity) {
    let caption = `${product.name}\nNarxi: ${product.price > 0 ? product.price.toLocaleString('uz-UZ') + ' so\'m' : (product.price_per_kg ? product.price_per_kg.toLocaleString('uz-UZ') + ' so\'m/kg' : '')}`;
    if (product.description) { caption += `\n\n_${product.description}_`; }
    const replyMarkup = getQuantityKeyboard(product, quantity);
    if (product.photo_url && product.photo_url.startsWith('http')) {
        bot.sendPhoto(chatId, product.photo_url, { caption: caption, parse_mode: 'Markdown', reply_markup: replyMarkup }).catch(() => {
            bot.sendMessage(chatId, caption, { parse_mode: 'Markdown', reply_markup: replyMarkup });
        });
    } else {
        bot.sendMessage(chatId, caption, { parse_mode: 'Markdown', reply_markup: replyMarkup });
    }
}

function updateQuantitySelector(chatId, messageId, product, quantity) { let caption = `${product.name}\nNarxi: ${product.price.toLocaleString('uz-UZ')} so'm`; if (product.description) { caption += `\n\n_${product.description}_`; } const replyMarkup = getQuantityKeyboard(product, quantity); bot.editMessageCaption(caption, { chat_id: chatId, message_id: messageId, parse_mode: 'Markdown', reply_markup: replyMarkup }).catch(() => {}); }

function showOrdersByStatus(chatId, status, emptyMessage) { const orders = readOrders().filter(o => o.status === status).reverse(); if (orders.length === 0) { bot.sendMessage(chatId, emptyMessage); return; } const orderButtons = orders.map(order => { const orderDate = new Date(order.date).toLocaleString('ru-RU'); return [{ text: `Buyurtma #${order.order_number} (${orderDate})`, callback_data: `admin_view_order_${order.order_id}` }]; }); bot.sendMessage(chatId, `Statusdagi buyurtmalar "${getStatusText(status)}":`, { reply_markup: { inline_keyboard: orderButtons } }); }

function showAdminProductsMenu(chatId, messageId) {
    const text = 'Mahsulotlarni boshqarish:';
    const keyboard = {
        inline_keyboard: [
            [{ text: "➕ Yangi mahsulot qo'shish", callback_data: 'admin_add_product' }],
            [{ text: "✏️ Mahsulotni tahrirlash", callback_data: 'admin_edit_product' }],
            [{ text: "❌ Mahsulotni o'chirish", callback_data: 'admin_delete_product' }]
        ]
    };
    if (messageId) {
        bot.editMessageText(text, { chat_id: chatId, message_id: messageId, reply_markup: keyboard }).catch(()=>{});
    } else {
        bot.sendMessage(chatId, text, { reply_markup: keyboard });
    }
}

function handleStartCommand(msg) {
    const chatId = msg.chat.id; userCarts[chatId] = []; userStates[chatId] = {};
    if (chatId.toString() === ADMIN_CHAT_ID) { bot.sendMessage(chatId, 'Salom, Admin! Boshqaruv paneli:', { reply_markup: { keyboard: [[{ text: ADMIN_BTN_NEW }], [{ text: ADMIN_BTN_ASSEMBLING }, { text: ADMIN_BTN_COMPLETED }], [{ text: ADMIN_BTN_PRODUCTS }]], resize_keyboard: true } }); }
    else {
        const welcomeText = `Assalomu alaykum, "One Mart" do'koniga xush kelibsiz!\n\n` + `ℹ️ **Botdan foydalanish bo'yicha qo'llanma:**\n\n` + `1. **Katalog:** "🛍️ Mahsulotlar katalogi" tugmasi orqali mahsulotlarni ko'rib chiqing.\n` + `2. **Savat:** Mahsulotlarni savatga qo'shing va "🛒 Savat" tugmasi orqali tekshiring.\n` + `3. **Izoh:** Savatda "✍️ Izoh qoldirish" tugmasi orqali buyurtmangizga qo'shimcha ma'lumot yozishingiz mumkin.\n` + `4. **Status:** Buyurtma berganingizdan so'ng, uning holatini /status buyrug'i orqali tekshirishingiz mumkin.\n\n` + `🚚 **Yetkazib berish:** Buyurtmalar har kuni soat 19:00 gacha qabul qilinadi va 19:30 dan keyin yetkazib beriladi. 19:00 dan keyin qilingan buyurtmalar ertasi kuni yetkaziladi.`;
        bot.sendMessage(chatId, welcomeText, { parse_mode: 'Markdown', reply_markup: { keyboard: [[{ text: "🛍️ Mahsulotlar katalogi" }, { text: "🛒 Savat" }], [{ text: "📞 Podderjka" }, { text: "🔄 Yangilash" }]], resize_keyboard: true } });
    }
}

bot.onText(/\/start/, handleStartCommand);
bot.onText(/🔄 Yangilash/, handleStartCommand);
bot.onText(/📞 Podderjka/, (msg) => { const supportText = `Qo'llab-quvvatlash xizmati:\n\n` + `Telefon: ${SUPPORT_PHONE}\n` + `Telegram: @${SUPPORT_USERNAME}`; bot.sendMessage(msg.chat.id, supportText); });
bot.onText(/\/admin/, (msg) => { if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return; bot.sendMessage(ADMIN_CHAT_ID, 'Admin Panel:', { reply_markup: { keyboard: [[{ text: ADMIN_BTN_NEW }], [{ text: ADMIN_BTN_ASSEMBLING }, { text: ADMIN_BTN_COMPLETED }], [{ text: ADMIN_BTN_PRODUCTS }]], resize_keyboard: true } }); });
bot.onText(/\/status/, (msg) => { const chatId = msg.chat.id; const orders = readOrders(); const lastActiveOrder = orders.filter(o => o.customer_chat_id === chatId && !['completed', 'cancelled'].includes(o.status)).pop(); if (lastActiveOrder) { const statusText = getStatusText(lastActiveOrder.status); const orderNumber = lastActiveOrder.order_number; const message = `Sizning #${orderNumber} raqamli buyurtmangiz holati: **${statusText}**`; bot.sendMessage(chatId, message, { parse_mode: 'Markdown' }); } else { bot.sendMessage(chatId, 'Sizda hozir faol buyurtmalar yo\'q.'); } });
bot.onText(/🛍️ Mahsulotlar katalogi/, (msg) => { if (msg.chat.id.toString() === ADMIN_CHAT_ID) return; showCategories(msg.chat.id); });
bot.onText(/🛒 Savat|\/cart/, (msg) => { if (msg.chat.id.toString() === ADMIN_CHAT_ID) return; showCart(msg.chat.id); });
bot.onText(new RegExp(ADMIN_BTN_NEW), (msg) => { if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return; showOrdersByStatus(ADMIN_CHAT_ID, 'new', 'Yangi buyurtmalar yo\'q.'); });
bot.onText(new RegExp(ADMIN_BTN_ASSEMBLING), (msg) => { if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return; const orders = readOrders().filter(o => ['assembling', 'ready', 'delivering'].includes(o.status)); if (orders.length === 0) { bot.sendMessage(ADMIN_CHAT_ID, 'Yig\'ilayotgan buyurtmalar yo\'q.'); return; } const orderButtons = orders.map(order => { const orderDate = new Date(order.date).toLocaleTimeString('ru-RU'); return [{ text: `#${order.order_number} (${getStatusText(order.status)}) - ${orderDate}`, callback_data: `admin_view_order_${order.order_id}` }]; }); bot.sendMessage(ADMIN_CHAT_ID, `Faol buyurtmalar:`, { reply_markup: { inline_keyboard: orderButtons } }); });
bot.onText(new RegExp(ADMIN_BTN_COMPLETED), (msg) => { if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return; showOrdersByStatus(ADMIN_CHAT_ID, 'completed', 'Bajarilgan buyurtmalar yo\'q.'); });
bot.onText(new RegExp(ADMIN_BTN_PRODUCTS), (msg) => { if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return; showAdminProductsMenu(msg.chat.id); });

bot.on('contact', (msg) => { const chatId = msg.chat.id; userStates[chatId] = { ...userStates[chatId], phone: msg.contact.phone_number }; bot.sendMessage(chatId, 'Rahmat! Endi, iltimos, buyurtmani yetkazib berish manzilini yuboring.', { reply_markup: { keyboard: [[{ text: "📍 Manzilni yuborish", request_location: true }]], one_time_keyboard: true, resize_keyboard: true } }); });
bot.on('location', (msg) => { const chatId = msg.chat.id; const userLocation = msg.location; const distanceMeters = geolib.getDistance(SHOP_COORDINATES, userLocation); const distanceKm = distanceMeters / 1000; if (distanceKm > MAX_DELIVERY_RADIUS_KM) { bot.sendMessage(chatId, `Kechirasiz, biz ${MAX_DELIVERY_RADIUS_KM} km radiusdan tashqariga yetkazib bera olmaymiz. Sizning masofangiz: ${distanceKm.toFixed(2)} km.`, { reply_markup: { remove_keyboard: true } }); return; } const cart = userCarts[chatId]; if (!cart || cart.length === 0) { bot.sendMessage(chatId, "Savatingiz bo'sh, iltimos, qaytadan boshlang."); return; } const subtotal = cart.reduce((sum, item) => sum + (item.price * (item.quantity || 1)), 0); const deliveryCost = subtotal >= FREE_DELIVERY_THRESHOLD ? 0 : DELIVERY_PRICE; const total = subtotal + deliveryCost; userStates[chatId] = { ...userStates[chatId], location: userLocation, deliveryCost: deliveryCost, total: total }; let confirmationMessage = "Iltimos, buyurtmangizni tasdiqlang:\n\n"; cart.forEach(item => { confirmationMessage += `▪️ ${item.name} ${item.quantity ? `x ${item.quantity} dona` : ''} = ${(item.price * (item.quantity || 1)).toLocaleString('uz-UZ')} so'm\n`; }); const state = userStates[chatId]; if (state && state.comment) { confirmationMessage += `\nIzoh: ${state.comment}\n`; } confirmationMessage += `\nMahsulotlar: ${subtotal.toLocaleString('uz-UZ')} so'm\nYetkazib berish: ${deliveryCost > 0 ? deliveryCost.toLocaleString('uz-UZ') + ' so\'m' : 'Bepul'}\n\nJami: ${total.toLocaleString('uz-UZ')} so'm`; bot.sendMessage(chatId, confirmationMessage, { reply_markup: { inline_keyboard: [ [{ text: "✅ Tasdiqlash", callback_data: 'confirm_order' }], [{ text: "❌ Bekor qilish", callback_data: 'cancel_order' }] ] } }); });

bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id; const messageId = query.message.message_id; const data = query.data;
    if (data.startsWith('admin_')) { const parts = data.split('_'); const action = parts[1]; const orderId = parseInt(parts.pop(), 10); if (action === 'view') { const order = readOrders().find(o => o.order_id === orderId); if (!order) { bot.answerCallbackQuery(query.id, { text: 'Buyurtma topilmadi!', show_alert: true }); return; } let details = `--- Buyurtma #${order.order_number} ---\n`; details += `Sana: ${new Date(order.date).toLocaleString('ru-RU')}\nMijoz raqami: ${order.customer_phone}\nHolat: ${getStatusText(order.status)}\n\n`; if (order.comment) { details += `Izoh: ${order.comment}\n\n`; } details += `Mahsulotlar:\n`; order.cart.forEach(item => { details += `- ${item.name} ${item.quantity ? `x ${item.quantity}` : ''}\n`; }); const { latitude, longitude } = order.location; details += `\nJami: ${order.total.toLocaleString('uz-UZ')} so'm\n📍 Manzil: http://googleusercontent.com/maps/google.com/0{latitude},${longitude}`; const statusButtons = []; if (order.status === 'new') { statusButtons.push({ text: '🛠 Yig\'ishni boshlash', callback_data: `admin_set_status_assembling_${order.order_id}` }); const now = new Date(); if (now.getHours() < 16) { statusButtons.push({ text: '❌ Bekor qilish', callback_data: `admin_set_status_cancelled_${order.order_id}` }); } } if (order.status === 'assembling') { statusButtons.push({ text: '✅ Tayyor', callback_data: `admin_set_status_ready_${order.order_id}` }); } if (order.status === 'ready') { statusButtons.push({ text: '🚚 Yetkazib berish', callback_data: `admin_set_status_delivering_${order.order_id}` }); } if (order.status === 'delivering') { statusButtons.push({ text: '🏁 Yetkazib berildi', callback_data: `admin_set_status_completed_${order.order_id}` }); } bot.sendMessage(chatId, details, { reply_markup: { inline_keyboard: [statusButtons] } }); } else if (action === 'set') { const newStatus = parts[2]; const allOrders = readOrders(); const orderIndex = allOrders.findIndex(o => o.order_id === orderId); if (orderIndex === -1) return; allOrders[orderIndex].status = newStatus; writeOrders(allOrders); const updatedOrder = allOrders[orderIndex]; bot.editMessageText(`Buyurtma #${updatedOrder.order_number} holati "${getStatusText(newStatus)}" ga o'zgartirildi.`, { chat_id: chatId, message_id: messageId }).catch(() => {}); const customerMessage = `Hurmatli mijoz, sizning #${updatedOrder.order_number} raqamli buyurtmangiz holati o'zgardi.\n\nYangi holat: **${getStatusText(newStatus)}**`; bot.sendMessage(updatedOrder.customer_chat_id, customerMessage, { parse_mode: 'Markdown' }); } bot.answerCallbackQuery(query.id); return; }
    if (data === 'back_to_categories') { showCategories(chatId, messageId); bot.answerCallbackQuery(query.id); return; }
    if (data.startsWith('category_')) { const categoryId = data.substring('category_'.length); if (query.message.photo) { await bot.deleteMessage(chatId, messageId).catch(() => {}); showProductsByCategory(chatId, categoryId); } else { showProductsByCategory(chatId, categoryId, messageId); } bot.answerCallbackQuery(query.id); return; }
    if (data.startsWith('product_')) { const productId = parseInt(data.split('_')[1], 10); const product = findProductById(productId); if (!product) { bot.answerCallbackQuery(query.id); return; } await bot.deleteMessage(chatId, messageId).catch(()=>{}); if (product.pricing_model === 'by_amount') { userStates[chatId] = { ...userStates[chatId], action: 'awaiting_product_amount', productId: productId }; const caption = `'${product.name}' uchun kerakli summani kiriting (masalan, 15000):\n\nBekor qilish uchun /cancel yozing.`; if (product.photo_url && product.photo_url.startsWith('http')) { bot.sendPhoto(chatId, product.photo_url, { caption: caption }); } else { bot.sendMessage(chatId, caption); } } else { showQuantitySelector(chatId, product, 1); } bot.answerCallbackQuery(query.id); return; }
    if (data.startsWith('increase_') || data.startsWith('decrease_')) { const parts = data.split('_'); const action = parts[0]; const productId = parseInt(parts[1], 10); let quantity = parseInt(parts[2], 10); const product = findProductById(productId); if (!product) { bot.answerCallbackQuery(query.id); return; } if (action === 'increase') { quantity++; } else if (action === 'decrease' && quantity > 1) { quantity--; } updateQuantitySelector(chatId, messageId, product, quantity); bot.answerCallbackQuery(query.id); return; }
    if (data.startsWith('addToCart_')) { const parts = data.split('_'); const productId = parseInt(parts[1], 10); const quantity = parseInt(parts[2], 10); const product = findProductById(productId); if (!product) { bot.answerCallbackQuery(query.id); return; } if (!userCarts[chatId]) { userCarts[chatId] = []; } const existingProductIndex = userCarts[chatId].findIndex(item => item.productId === productId); if (existingProductIndex > -1) { userCarts[chatId][existingProductIndex].quantity += quantity; } else { userCarts[chatId].push({ id: `${product.id}_${Date.now()}`, productId: product.id, name: product.name, quantity: quantity, price: product.price, type: 'standard' }); } bot.answerCallbackQuery(query.id, { text: `✅ ${product.name} (${quantity} dona) savatga qo'shildi!` }); await bot.deleteMessage(chatId, messageId).catch(() => {}); showCategories(chatId); return; }
    if (data === 'confirm_order') { const cart = userCarts[chatId]; const state = userStates[chatId]; if (!cart || !state || !state.phone || !state.location) { bot.answerCallbackQuery(query.id, { text: "Xatolik yuz berdi...", show_alert: true }); return; } const { newOrderId, newOrderNumber } = saveOrderToJson(chatId, cart, state); const orderTime = new Date(); let deliveryMessage; if (orderTime.getHours() >= 19) { deliveryMessage = "Sizning buyurtmangiz ertaga 19:30 dan keyin yetkazib beriladi."; } else { deliveryMessage = "Sizning buyurtmangiz bugun 19:30 dan keyin yetkazib beriladi."; } let adminMessage = `🔔 Yangi buyurtma! #${newOrderNumber}\n\n`; adminMessage += `Mijoz raqami: ${state.phone}\n\n`; if (state.comment) { adminMessage += `Izoh: ${state.comment}\n\n`; } cart.forEach(item => { adminMessage += `▪️ ${item.name} ${item.quantity ? `x ${item.quantity}` : ''}\n`; }); adminMessage += `\nJami: ${state.total.toLocaleString('uz-UZ')} so'm\n`; const { latitude, longitude } = state.location; adminMessage += `📍 Manzil: http://googleusercontent.com/maps/google.com/0{latitude},${longitude}`; bot.sendMessage(ADMIN_CHAT_ID, adminMessage, { reply_markup: { inline_keyboard: [[{ text: `Buyurtmani ko'rish (#${newOrderNumber})`, callback_data: `admin_view_order_${newOrderId}` }]] } }); await bot.deleteMessage(chatId, messageId).catch(()=>{}); bot.sendMessage(chatId, `Rahmat! Sizning #${newOrderNumber} raqamli buyurtmangiz qabul qilindi.\n\n${deliveryMessage}\n\nHolatini /status buyrug'i orqali kuzatishingiz mumkin.`, { reply_markup: { keyboard: [[{ text: "🛍️ Mahsulotlar katalogi" }, { text: "🛒 Savat" }], [{ text: "📞 Podderjka" }, { text: "🔄 Yangilash" }]], resize_keyboard: true } }); userCarts[chatId] = []; delete userStates[chatId]; bot.answerCallbackQuery(query.id); return; }
    if (data === 'leave_comment') { userStates[chatId] = { ...userStates[chatId], action: 'awaiting_comment' }; bot.answerCallbackQuery(query.id); bot.sendMessage(chatId, 'Buyurtmangizga izoh yozing:'); return; }
    if (data.startsWith('cart_')) { const parts = data.split('_'); const action = parts[1]; const cartItemId = parts.slice(2).join('_'); const cart = userCarts[chatId]; if (!cart) { bot.answerCallbackQuery(query.id); return; } const productIndex = cart.findIndex(item => item.id.toString() === cartItemId.toString()); if (productIndex === -1) { bot.answerCallbackQuery(query.id); return; } const item = cart[productIndex]; if (item.type === 'standard') { if (action === 'incr') { item.quantity++; } else if (action === 'decr') { if (item.quantity > 1) { item.quantity--; } else { cart.splice(productIndex, 1); } } } if (action === 'del') { cart.splice(productIndex, 1); } showCart(chatId, messageId); bot.answerCallbackQuery(query.id); }
    else if (data === 'clear_cart') { userCarts[chatId] = []; showCart(chatId, messageId); bot.answerCallbackQuery(query.id, { text: 'Savat tozalandi!' }); }
    else if (data === 'checkout') { const cart = userCarts[chatId]; if (!cart || cart.length === 0) { bot.answerCallbackQuery(query.id, { text: 'Sizning savatingiz bo\'sh!', show_alert: true }); return; } const total = cart.reduce((sum, item) => sum + (item.price * (item.quantity || 1)), 0); if (total < MIN_ORDER_AMOUNT) { bot.answerCallbackQuery(query.id, { text: `Minimal buyurtma miqdori ${MIN_ORDER_AMOUNT.toLocaleString('uz-UZ')} so'm.`, show_alert: true }); return; } bot.sendMessage(chatId, 'Yetkazib berish uchun telefon raqamingizni yuboring.', { reply_markup: { keyboard: [[{ text: "📱 Telefon raqamni yuborish", request_contact: true }]], one_time_keyboard: true, resize_keyboard: true } }); bot.answerCallbackQuery(query.id); }
    else if (data === 'cancel_order') { userCarts[chatId] = []; delete userStates[chatId]; bot.editMessageText("Buyurtmangiz bekor qilindi.", { chat_id: chatId, message_id: messageId }); }
    else { bot.answerCallbackQuery(query.id); }
});

bot.on('message', (msg) => {
    if (msg.text && msg.text.startsWith('/')) { return; }
    const chatId = msg.chat.id; const state = userStates[chatId];
    if (!state || !state.action) return;
    if (msg.text && msg.text.toLowerCase() === '/cancel') { if (state) { delete userStates[chatId]; bot.sendMessage(chatId, "Amal bekor qilindi."); } return; }
    
    if (state.action === 'awaiting_product_amount') {
        const amount = parseInt(msg.text, 10);
        if (isNaN(amount) || amount <= 0 || amount < 1000) { bot.sendMessage(chatId, `Xatolik! Iltimos, 1000 so'mdan yuqori, faqat musbat raqam yuboring.`); return; }
        const product = findProductById(state.productId);
        if (!product) { bot.sendMessage(chatId, "Xatolik: mahsulot topilmadi."); delete userStates[chatId]; return; }
        if (!userCarts[chatId]) { userCarts[chatId] = []; }
        const cartItemId = `${product.id}_${Date.now()}`;
        userCarts[chatId].push({ id: cartItemId, productId: product.id, name: `${product.name} (${amount.toLocaleString('uz-UZ')} so'm)`, price: amount, type: 'by_amount' });
        bot.sendMessage(chatId, `✅ ${product.name} (${amount.toLocaleString('uz-UZ')} so'm) savatga qo'shildi!`);
        delete userStates[chatId];
        showCategories(chatId);
    } else if (state.action === 'awaiting_comment') {
        userStates[chatId] = { ...userStates[chatId], comment: msg.text, action: null };
        bot.sendMessage(chatId, "Izohingiz qabul qilindi!");
        showCart(chatId);
    }
});