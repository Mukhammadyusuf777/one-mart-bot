const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const geolib = require('geolib');

// ================================================================= //
// --- НАСТРОЙКИ ---
// ================================================================= //
// !!! ВСТАВЬТЕ СЮДА ВАШ АКТУАЛЬНЫЙ API-ТОКЕН !!!
const TOKEN = process.env.TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;
const SUPPORT_PHONE = process.env.SUPPORT_PHONE;
const SUPPORT_USERNAME = process.env.SUPPORT_USERNAME;

// Кнопки для админ-панели
const ADMIN_BTN_NEW = '🆕 Yangi buyurtmalar';
const ADMIN_BTN_ASSEMBLING = '🛠 Yig\'ilayotganlar';
const ADMIN_BTN_COMPLETED = '✅ Bajarilganlar';
const ADMIN_BTN_PRODUCTS = '📦 Mahsulotlar';
const ADMIN_BTN_ADD_PRODUCT = '➕ Yangi mahsulot qo\'shish';
const ADMIN_BTN_EDIT_PRODUCT = '✏️ Mahsulotni tahrirlash';
const ADMIN_BTN_DELETE_PRODUCT = '❌ Mahsulotni o\'chirish';
const ADMIN_BTN_BACK_TO_ADMIN_MENU = '⬅️ Admin panelga qaytish';
const ADMIN_BTN_BACK_TO_PRODUCTS_MENU = '⬅️ Mahsulotlar menyusiga qaytish';


// Пути к файлам данных
const ORDERS_FILE_PATH = 'orders.json';
const PRODUCTS_FILE_PATH = 'products.json';

// Настройки заказа и доставки
const MIN_ORDER_AMOUNT = 50000; // Минимальная сумма заказа
const DELIVERY_PRICE = 5000;    // Стоимость доставки
const FREE_DELIVERY_THRESHOLD = 100000; // От какой суммы бесплатная доставка
const MAX_DELIVERY_RADIUS_KM = 3; // Максимальный радиус доставки от магазина

// Координаты магазина (центр доставки)
const SHOP_COORDINATES = { latitude: 40.77428116915117, longitude: 72.28896394605583 };

// ================================================================= //
// --- ИНИЦИАЛИЗАЦИЯ БОТА И ХРАНИЛИЩ ---
// ================================================================= //
const bot = new TelegramBot(TOKEN, { polling: true });

let db;
const userCarts = {};
const userStates = {};

console.log('"One Mart" (FINAL v.2.2 - Full Admin & Stable) ishga tushirildi...');

// Проверка и инициализация файлов данных
function initializeDataFiles() {
    if (!fs.existsSync(PRODUCTS_FILE_PATH)) {
        console.warn(`"${PRODUCTS_FILE_PATH}" topilmadi. Avtomatik yaratiladi.`);
        db = {
            categories: [
                { "id": "mevalar_sabzavotlar", "name": "Mevalar va Sabzavotlar 🍎" },
                { "id": "sweets_bakery", "name": "Shirinliklar, Pechenye va Pishiriqlar 🍪" },
                { "id": "drinks", "name": "Ichimliklar 🥤" }
            ],
            products: [
                {
                    "id": 1,
                    "category": "mevalar_sabzavotlar",
                    "name": "Olma (kg)",
                    "pricing_model": "by_amount", // Продается по сумме
                    "price": 0,
                    "price_per_kg": 15000, // Примерная цена за кг
                    "description": "Bu mahsulot narx bo'yicha sotiladi. Kerakli summani keyingi qadamda kiritasiz.",
                    "photo_url": "https://i.ibb.co/c2p0FFh/placeholder.png"
                },
                {
                    "id": 2,
                    "category": "sweets_bakery",
                    "name": "Non (buxanka)",
                    "price": 3000,
                    "pricing_model": "standard", // Продается по штукам
                    "description": null,
                    "photo_url": "https://i.ibb.co/NsbyHwB/bread.png"
                }
            ]
        };
        saveDb();
    } else {
        db = JSON.parse(fs.readFileSync(PRODUCTS_FILE_PATH, 'utf8'));
    }

    if (!fs.existsSync(ORDERS_FILE_PATH)) {
        console.warn(`"${ORDERS_FILE_PATH}" topilmadi. Avtomatik yaratiladi.`);
        fs.writeFileSync(ORDERS_FILE_PATH, JSON.stringify([], null, 2));
    }
}
initializeDataFiles();


// ================================================================= //
// --- ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ---
// ================================================================= //
const readOrders = () => {
    if (!fs.existsSync(ORDERS_FILE_PATH)) return [];
    try {
        const fileContent = fs.readFileSync(ORDERS_FILE_PATH, 'utf8');
        return fileContent ? JSON.parse(fileContent) : [];
    } catch (e) {
        console.error('Ошибка чтения orders.json:', e);
        return [];
    }
};

const writeOrders = (orders) => {
    fs.writeFileSync(ORDERS_FILE_PATH, JSON.stringify(orders, null, 2));
};

const getStatusText = (status) => {
    const statuses = {
        new: 'Yangi',
        assembling: 'Yig\'ilmoqda',
        ready: 'Tayyor',
        delivering: 'Yetkazilmoqda',
        completed: 'Yetkazib berildi',
        cancelled: 'Bekor qilindi'
    };
    return statuses[status] || status;
};

const findProductById = (productId) => {
    return db.products.find(p => p.id === productId);
};

const findCategoryById = (categoryId) => {
    return db.categories.find(c => c.id === categoryId);
};

function saveDb() {
    fs.writeFileSync(PRODUCTS_FILE_PATH, JSON.stringify(db, null, 2));
    // Перезагружаем db после сохранения
    db = JSON.parse(fs.readFileSync(PRODUCTS_FILE_PATH, 'utf8'));
}

function saveOrderToJson(chatId, cart, state) {
    const orders = readOrders();
    const lastOrder = orders.length > 0 ? orders[orders.length - 1] : null;
    const newOrderNumber = lastOrder && lastOrder.order_number ? lastOrder.order_number + 1 : 1001; // Начинаем с 1001
    const newOrderId = Date.now();
    const newOrder = {
        order_id: newOrderId,
        order_number: newOrderNumber,
        date: new Date().toISOString(),
        customer_chat_id: chatId,
        customer_phone: state.phone,
        cart: cart,
        delivery_cost: state.deliveryCost,
        total: state.total,
        location: state.location,
        status: 'new',
        comment: state.comment || null
    };
    orders.push(newOrder);
    writeOrders(orders);
    return { newOrderId, newOrderNumber };
}

// --- Функции отображения для пользователя ---
function showCart(chatId, messageId = null) {
    const cart = userCarts[chatId];
    if (!cart || cart.length === 0) {
        const emptyText = 'Sizning savatingiz bo\'sh.';
        if (messageId) {
            bot.editMessageText(emptyText, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => { });
        } else {
            bot.sendMessage(chatId, emptyText);
        }
        return;
    }

    let messageText = '🛒 Sizning savatingiz:\n\n';
    let total = 0;
    const cartKeyboard = [];

    cart.forEach(item => {
        if (item.type === 'by_amount') {
            total += item.price;
            messageText += `▪️ ${item.name}: ${item.price.toLocaleString('uz-UZ')} so'm\n`;
            cartKeyboard.push([
                { text: `❌ ${item.name}`, callback_data: `cart_del_amount_${item.id}` }
            ]);
        } else { // standard product
            const itemTotal = item.price * item.quantity;
            total += itemTotal;
            messageText += `▪️ ${item.name} (${item.quantity} dona): ${itemTotal.toLocaleString('uz-UZ')} so'm\n`;
            cartKeyboard.push([
                { text: `➖ ${item.name}`, callback_data: `cart_decr_${item.productId}` },
                { text: `➕`, callback_data: `cart_incr_${item.productId}` },
                { text: `❌`, callback_data: `cart_del_${item.productId}` }
            ]);
        }
    });

    messageText += `\nJami: ${total.toLocaleString('uz-UZ')} so'm`;
    
    const state = userStates[chatId];
    if (state && state.comment) {
        messageText += `\n\n✍️ Izoh: ${state.comment}`;
    }

    cartKeyboard.push(
        [{ text: "✍️ Izoh qoldirish", callback_data: 'leave_comment' }]
    );
    cartKeyboard.push(
        [{ text: "🧹 Savatni tozalash", callback_data: 'clear_cart' }],
        [{ text: "✅ Buyurtmani rasmiylashtirish", callback_data: 'checkout' }]
    );

    if (messageId) {
        bot.editMessageText(messageText, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: cartKeyboard } }).catch(() => { });
    } else {
        bot.sendMessage(chatId, messageText, { reply_markup: { inline_keyboard: cartKeyboard } });
    }
}

function showCategories(chatId, messageId = null) {
    const categoryButtons = db.categories.map(category => (
        [{ text: category.name, callback_data: 'category_' + category.id }]
    ));

    const text = 'Kategoriyani tanlang:';
    if (messageId) {
        bot.editMessageText(text, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: categoryButtons } }).catch(() => { });
    } else {
        bot.sendMessage(chatId, text, { reply_markup: { inline_keyboard: categoryButtons } });
    }
}

function showProductsByCategory(chatId, categoryId, messageId = null) {
    const productsInCategory = db.products.filter(p => p.category === categoryId);
    const category = findCategoryById(categoryId);

    const backButton = [[{ text: '⬅️ Kategoriyalarga qaytish', callback_data: 'back_to_categories' }]];

    if (productsInCategory.length === 0) {
        const text = `Bu kategoriyada hozircha mahsulotlar yo'q.`;
        bot.editMessageText(text, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: backButton } }).catch(() => { });
        return;
    }

    const productButtons = productsInCategory.map(product => {
        let priceText = '';
        if (product.pricing_model === 'by_amount' && product.price_per_kg > 0) {
            priceText = `~${product.price_per_kg.toLocaleString('uz-UZ')} so'm/kg`;
        } else if (product.price > 0) {
            priceText = `${product.price.toLocaleString('uz-UZ')} so'm`;
        }
        return [{ text: `${product.name} - ${priceText}`, callback_data: `product_${product.id}` }];
    });

    productButtons.push(backButton[0]);

    const text = `Kategoriya: *${category ? category.name : 'Noma\'lum'}*\nMahsulotni tanlang:`;
    if (messageId) {
        bot.editMessageText(text, { chat_id: chatId, message_id: messageId, parse_mode: 'Markdown', reply_markup: { inline_keyboard: productButtons } }).catch(() => { });
    } else {
        bot.sendMessage(chatId, text, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: productButtons } });
    }
}

function getQuantityKeyboard(product, quantity) {
    const priceForQuantity = product.price * quantity;
    const buttons = [
        [{ text: '➖', callback_data: `decrease_${product.id}_${quantity}` },
        { text: `${quantity}`, callback_data: 'ignore' },
        { text: '➕', callback_data: `increase_${product.id}_${quantity}` }],
        [{ text: `Savatga qo'shish (${priceForQuantity.toLocaleString('uz-UZ')} so'm)`, callback_data: `addToCart_${product.id}_${quantity}` }],
        [{ text: '⬅️ Mahsulotlarga qaytish', callback_data: 'category_' + product.category }]
    ];
    return { inline_keyboard: buttons };
}

function showQuantitySelector(chatId, product, quantity = 1, messageId = null) {
    if (product.pricing_model === 'by_amount') {
        let caption = `${product.name}\n`;
        caption += `Narxi: ~${product.price_per_kg.toLocaleString('uz-UZ')} so'm/kg\n`;
        caption += `\n_${product.description || 'Kerakli pul miqdori bo\'yicha savatga qo\'shishingiz mumkin.'}_`;
        bot.sendMessage(chatId, caption + `\n\nIltimos, '${product.name}' uchun kerakli summani kiriting (masalan, 15000):`, {
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [[{ text: '⬅️ Bekor qilish', callback_data: 'back_to_products_' + product.category }]] }
        });
        userStates[chatId] = { ...userStates[chatId], action: 'awaiting_product_amount', productId: product.id };
        return;
    }

    let caption = `${product.name}\nNarxi: ${product.price.toLocaleString('uz-UZ')} so'm\n`;
    if (product.description) caption += `\n_${product.description}_`;
    const replyMarkup = getQuantityKeyboard(product, quantity);

    const sendOptions = { caption: caption, parse_mode: 'Markdown', reply_markup: replyMarkup };

    if (product.photo_url && product.photo_url.startsWith('http')) {
        if (messageId) {
            bot.editMessageMedia({ type: 'photo', media: product.photo_url, caption: caption, parse_mode: 'Markdown' }, { chat_id: chatId, message_id: messageId, reply_markup: replyMarkup }).catch(() => {
                bot.sendPhoto(chatId, product.photo_url, sendOptions);
            });
        } else {
            bot.sendPhoto(chatId, product.photo_url, sendOptions).catch(() => {
                bot.sendMessage(chatId, caption, { parse_mode: 'Markdown', reply_markup: replyMarkup });
            });
        }
    } else {
        if (messageId) {
            bot.editMessageText(caption, { chat_id: chatId, message_id: messageId, parse_mode: 'Markdown', reply_markup: replyMarkup }).catch(() => { });
        } else {
            bot.sendMessage(chatId, caption, { parse_mode: 'Markdown', reply_markup: replyMarkup });
        }
    }
}


function updateQuantitySelector(chatId, messageId, product, quantity) {
    let caption = `${product.name}\nNarxi: ${product.price.toLocaleString('uz-UZ')} so'm`;
    if (product.description) caption += `\n\n_${product.description}_`;
    const replyMarkup = getQuantityKeyboard(product, quantity);

    if (db.products.find(p => p.id === product.id && p.photo_url && p.photo_url.startsWith('http'))) {
        bot.editMessageCaption(caption, { chat_id: chatId, message_id: messageId, parse_mode: 'Markdown', reply_markup: replyMarkup }).catch(() => {});
    } else {
        bot.editMessageText(caption, { chat_id: chatId, message_id: messageId, parse_mode: 'Markdown', reply_markup: replyMarkup }).catch(() => {});
    }
}


// --- Функции отображения для админа ---
function showOrdersByStatus(chatId, status, emptyMessage) {
    const orders = readOrders().filter(o => o.status === status).reverse();
    if (orders.length === 0) {
        bot.sendMessage(chatId, emptyMessage);
        return;
    }

    const orderButtons = orders.map(order => {
        const orderDate = new Date(order.date).toLocaleString('ru-RU');
        return [{ text: `Buyurtma #${order.order_number} (${orderDate})`, callback_data: `admin_view_order_${order.order_id}` }];
    });

    bot.sendMessage(chatId, `Statusdagi buyurtmalar "${getStatusText(status)}":`, {
        reply_markup: {
            inline_keyboard: orderButtons
        }
    });
}

function showAdminProductsMenu(chatId, messageId = null) {
    const text = 'Mahsulotlarni boshqarish:';
    const keyboard = {
        inline_keyboard: [
            [{ text: ADMIN_BTN_ADD_PRODUCT, callback_data: 'admin_add_product' }],
            [{ text: ADMIN_BTN_EDIT_PRODUCT, callback_data: 'admin_edit_product' }],
            [{ text: ADMIN_BTN_DELETE_PRODUCT, callback_data: 'admin_delete_product' }],
            [{ text: ADMIN_BTN_BACK_TO_ADMIN_MENU, callback_data: 'admin_main_menu' }]
        ]
    };
    if (messageId) {
        bot.editMessageText(text, { chat_id: chatId, message_id: messageId, reply_markup: keyboard }).catch(() => { });
    } else {
        bot.sendMessage(chatId, text, { reply_markup: keyboard });
    }
}

function showAdminCategoriesList(chatId, actionType, messageId = null) {
    const categoryButtons = db.categories.map(category => (
        [{ text: category.name, callback_data: `admin_${actionType}_category_${category.id}` }]
    ));
    categoryButtons.push([{ text: ADMIN_BTN_BACK_TO_PRODUCTS_MENU, callback_data: 'admin_products_menu' }]);

    const text = 'Kategoriyani tanlang:';
    if (messageId) {
        bot.editMessageText(text, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: categoryButtons } }).catch(() => { });
    } else {
        bot.sendMessage(chatId, text, { reply_markup: { inline_keyboard: categoryButtons } });
    }
}

function showAdminProductsList(chatId, categoryId, actionType, messageId = null) {
    const productsInCategory = db.products.filter(p => p.category === categoryId);
    const category = findCategoryById(categoryId);

    const backButton = [[{ text: '⬅️ Kategoriyalarga qaytish', callback_data: `admin_${actionType}_back_to_categories` }]];

    if (productsInCategory.length === 0) {
        const text = `Bu kategoriyada hozircha mahsulotlar yo'q.`;
        bot.editMessageText(text, { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: backButton } }).catch(() => {});
        return;
    }

    const productButtons = productsInCategory.map(product => {
        let priceText = '';
        if (product.pricing_model === 'by_amount' && product.price_per_kg > 0) {
            priceText = `~${product.price_per_kg.toLocaleString('uz-UZ')} so'm/kg`;
        } else if (product.price > 0) {
            priceText = `${product.price.toLocaleString('uz-UZ')} so'm`;
        }
        return [{ text: `${product.name} - ${priceText}`, callback_data: `admin_${actionType}_product_${product.id}` }];
    });

    productButtons.push(backButton[0]);

    const text = `Kategoriya: *${category ? category.name : 'Noma\'lum'}*\nQaysi mahsulotni ${actionType === 'edit' ? 'tahrirlamoqchisiz' : 'o\'chirmoqchisiz'}?`;
    bot.editMessageText(text, { chat_id: chatId, message_id: messageId, parse_mode: 'Markdown', reply_markup: { inline_keyboard: productButtons } }).catch(() => {});
}


// ================================================================= //
// --- ОБРАБОТЧИКИ КОМАНД И ТЕКСТА ---
// ================================================================= //
function handleStartCommand(msg) {
    const chatId = msg.chat.id;
    userCarts[chatId] = [];
    userStates[chatId] = {};

    if (chatId.toString() === ADMIN_CHAT_ID) {
        bot.sendMessage(chatId, 'Salom, Admin! Boshqaruv paneli:', {
            reply_markup: {
                keyboard: [
                    [{ text: ADMIN_BTN_NEW }],
                    [{ text: ADMIN_BTN_ASSEMBLING }, { text: ADMIN_BTN_COMPLETED }],
                    [{ text: ADMIN_BTN_PRODUCTS }]
                ],
                resize_keyboard: true
            }
        });
    } else {
        const welcomeText = `Assalomu alaykum, "One Mart" do'koniga xush kelibsiz!\n\n` +
            `ℹ️ **Botdan foydalanish bo'yicha qo'llanma:**\n\n` +
            `1. **Katalog:** "🛍️ Mahsulotlar katalogi" tugmasi orqali mahsulotlarni ko'rib chiqing.\n` +
            `2. **Savat:** Mahsulotlarni savatga qo'shing va "🛒 Savat" tugmasi orqali tekshiring.\n` +
            `3. **Izoh:** Savatda "✍️ Izoh qoldirish" tugmasi orqali buyurtmangizga qo'shimcha ma'lumot yozishingiz mumkin.\n` +
            `4. **Status:** Buyurtma berganingizdan so'ng, uning holatini /status buyrug'i orqali tekshirishingiz mumkin.\n\n` +
            `🚚 **Yetkazib berish:** Buyurtmalar har kuni soat 19:00 gacha qabul qilinadi va 19:30 dan keyin yetkazib beriladi. 19:00 dan keyin qilingan buyurtmalar ertasi kuni yetkaziladi.`;
        bot.sendMessage(chatId, welcomeText, {
            parse_mode: 'Markdown',
            reply_markup: {
                keyboard: [
                    [{ text: "🛍️ Mahsulotlar katalogi" }, { text: "🛒 Savat" }],
                    [{ text: "📞 Yordam" }, { text: "🔄 Yangilash" }]
                ],
                resize_keyboard: true
            }
        });
    }
}

bot.onText(/\/start/, handleStartCommand);
bot.onText(/🔄 Yangilash/, handleStartCommand);
bot.onText(/\/cancel/, (msg) => {
    const chatId = msg.chat.id;
    delete userStates[chatId];
    bot.sendMessage(chatId, 'Amal bekor qilindi.');
    handleStartCommand(msg);
});


bot.onText(/📞 Yordam/, (msg) => {
    const supportText = `Qo'llab-quvvatlash xizmati:\n\n` +
        `Telefon: ${SUPPORT_PHONE}\n` +
        `Telegram: @${SUPPORT_USERNAME}`;
    bot.sendMessage(msg.chat.id, supportText);
});

bot.onText(/\/admin/, (msg) => {
    if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return;
    handleStartCommand(msg); // Show admin panel
});

bot.onText(/\/status/, (msg) => {
    const chatId = msg.chat.id;
    const orders = readOrders();
    const lastActiveOrder = orders.filter(o => o.customer_chat_id === chatId && !['completed', 'cancelled'].includes(o.status)).pop();

    if (lastActiveOrder) {
        const statusText = getStatusText(lastActiveOrder.status);
        const orderNumber = lastActiveOrder.order_number;
        const message = `Sizning #${orderNumber} raqamli buyurtmangiz holati: **${statusText}**`;
        bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
    } else {
        bot.sendMessage(chatId, 'Sizda hozir faol buyurtmalar yo\'q.');
    }
});

bot.onText(/🛍️ Mahsulotlar katalogi/, (msg) => {
    if (msg.chat.id.toString() === ADMIN_CHAT_ID) return;
    showCategories(msg.chat.id);
});

bot.onText(/🛒 Savat|\/cart/, (msg) => {
    if (msg.chat.id.toString() === ADMIN_CHAT_ID) return;
    showCart(msg.chat.id);
});


// --- Обработчики кнопок админ-панели ---
bot.onText(new RegExp(ADMIN_BTN_NEW), (msg) => {
    if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return;
    showOrdersByStatus(ADMIN_CHAT_ID, 'new', 'Yangi buyurtmalar yo\'q.');
});

bot.onText(new RegExp(ADMIN_BTN_ASSEMBLING), (msg) => {
    if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return;
    const orders = readOrders().filter(o => ['assembling', 'ready', 'delivering'].includes(o.status));
    if (orders.length === 0) {
        bot.sendMessage(ADMIN_CHAT_ID, 'Yig\'ilayotgan buyurtmalar yo\'q.');
        return;
    }
    const orderButtons = orders.map(order => {
        const orderDate = new Date(order.date).toLocaleTimeString('ru-RU');
        return [{ text: `#${order.order_number} (${getStatusText(order.status)}) - ${orderDate}`, callback_data: `admin_view_order_${order.order_id}` }];
    });
    bot.sendMessage(ADMIN_CHAT_ID, `Faol buyurtmalar:`, { reply_markup: { inline_keyboard: orderButtons } });
});

bot.onText(new RegExp(ADMIN_BTN_COMPLETED), (msg) => {
    if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return;
    showOrdersByStatus(ADMIN_CHAT_ID, 'completed', 'Bajarilgan buyurtmalar yo\'q.');
});

bot.onText(new RegExp(ADMIN_BTN_PRODUCTS), (msg) => {
    if (msg.chat.id.toString() !== ADMIN_CHAT_ID) return;
    showAdminProductsMenu(msg.chat.id);
});


// ================================================================= //
// --- ОБРАБОТЧИКИ КОНТАКТОВ И ЛОКАЦИЙ ---
// ================================================================= //
bot.on('contact', (msg) => {
    const chatId = msg.chat.id;
    if (msg.contact && msg.contact.phone_number) {
        userStates[chatId] = { ...userStates[chatId], phone: msg.contact.phone_number };
        bot.sendMessage(chatId, 'Rahmat! Endi, iltimos, buyurtmani yetkazib berish manzilini yuboring.', {
            reply_markup: {
                keyboard: [[{ text: "📍 Manzilni yuborish", request_location: true }]],
                one_time_keyboard: true,
                resize_keyboard: true
            }
        });
    } else {
        bot.sendMessage(chatId, 'Kechirasiz, telefon raqamingizni qabul qilib bo\'lmadi. Qaytadan urinib ko\'ring.');
    }
});

bot.on('location', (msg) => {
    const chatId = msg.chat.id;
    const userLocation = msg.location;
    const distanceMeters = geolib.getDistance(SHOP_COORDINATES, userLocation);
    const distanceKm = distanceMeters / 1000;

    if (distanceKm > MAX_DELIVERY_RADIUS_KM) {
        bot.sendMessage(chatId, `Kechirasiz, biz ${MAX_DELIVERY_RADIUS_KM} km radiusdan tashqariga yetkazib bera olmaymiz. Sizning masofangiz: ${distanceKm.toFixed(2)} km.`, {
            reply_markup: { remove_keyboard: true }
        });
        delete userStates[chatId];
        return;
    }

    const cart = userCarts[chatId];
    if (!cart || cart.length === 0) {
        bot.sendMessage(chatId, "Savatingiz bo'sh, iltimos, qaytadan boshlang.");
        delete userStates[chatId];
        return;
    }

    const subtotal = cart.reduce((sum, item) => sum + (item.price * (item.quantity || 1)), 0);
    const deliveryCost = subtotal >= FREE_DELIVERY_THRESHOLD ? 0 : DELIVERY_PRICE;
    const total = subtotal + deliveryCost;

    userStates[chatId] = { ...userStates[chatId], location: userLocation, deliveryCost: deliveryCost, total: total };

    let confirmationMessage = "Iltimos, buyurtmangizni tasdiqlang:\n\n";
    cart.forEach(item => {
        confirmationMessage += `▪️ ${item.name} ${item.quantity ? `x ${item.quantity} dona` : `(${item.price.toLocaleString('uz-UZ')} so'm)`} = ${(item.price * (item.quantity || 1)).toLocaleString('uz-UZ')} so'm\n`;
    });

    const state = userStates[chatId];
    if (state && state.comment) {
        confirmationMessage += `\nIzoh: ${state.comment}\n`;
    }

    confirmationMessage += `\nMahsulotlar: ${subtotal.toLocaleString('uz-UZ')} so'm\n`;
    confirmationMessage += `Yetkazib berish: ${deliveryCost > 0 ? deliveryCost.toLocaleString('uz-UZ') + ' so\'m' : 'Bepul'}\n`;
    confirmationMessage += `\nJami: **${total.toLocaleString('uz-UZ')} so'm**`;

    bot.sendMessage(chatId, confirmationMessage, {
        parse_mode: 'Markdown',
        reply_markup: {
            inline_keyboard: [
                [{ text: "✅ Tasdiqlash", callback_data: 'confirm_order' }],
                [{ text: "❌ Bekor qilish", callback_data: 'cancel_order' }]
            ]
        }
    });
});

// ================================================================= //
// --- ГЛАВНЫЙ ОБРАБОТЧИК CALLBACK_QUERY ---
// ================================================================= //
bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id;
    const messageId = query.message.message_id;
    const data = query.data;

    await bot.answerCallbackQuery(query.id).catch(() => {});

    // --- ОБРАБОТКА АДМИН-КНОПОК ---
    if (chatId.toString() === ADMIN_CHAT_ID && data.startsWith('admin_')) {
        const parts = data.split('_');
        const action = parts[1];
        
        if (action === 'view') { // admin_view_order_...
            const orderId = parseInt(parts.pop(), 10);
            const order = readOrders().find(o => o.order_id === orderId);
            if (!order) return bot.editMessageText('Buyurtma topilmadi!', {chat_id: chatId, message_id: messageId});

            let details = `--- Buyurtma #${order.order_number} ---\n`;
            details += `Sana: ${new Date(order.date).toLocaleString('ru-RU')}\n`;
            details += `Mijoz raqami: ${order.customer_phone}\n`;
            details += `Holat: **${getStatusText(order.status)}**\n\n`;
            if (order.comment) details += `Izoh: ${order.comment}\n\n`;
            details += `Mahsulotlar:\n`;
            order.cart.forEach(item => {
                details += `- ${item.name} ${item.quantity ? `x ${item.quantity} dona` : `(${item.price.toLocaleString('uz-UZ')} so'm)`}\n`;
            });
            details += `\nJami: ${order.total.toLocaleString('uz-UZ')} so'm\n`;
            details += `📍 Manzil: [Google Xarita](http://google.com/maps/search/?api=1&query=${order.location.latitude},${order.location.longitude})`;

            const statusKeyboard = [
                [{ text: '🛠 Yig\'ilmoqda', callback_data: `admin_setstatus_${order.order_id}_assembling` }],
                [{ text: '✅ Tayyor', callback_data: `admin_setstatus_${order.order_id}_ready` }],
                [{ text: '🚚 Yetkazilmoqda', callback_data: `admin_setstatus_${order.order_id}_delivering` }],
                [{ text: '🏁 Bajarildi', callback_data: `admin_setstatus_${order.order_id}_completed` }],
                [{ text: '❌ Bekor qilish', callback_data: `admin_setstatus_${order.order_id}_cancelled` }]
            ];
            
            bot.sendMessage(chatId, details, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: statusKeyboard } });

        } else if (action === 'setstatus') { // admin_setstatus_...
            const orderId = parseInt(parts[2], 10);
            const newStatus = parts[3];
            let orders = readOrders();
            const orderIndex = orders.findIndex(o => o.order_id === orderId);
            if (orderIndex === -1) return;

            orders[orderIndex].status = newStatus;
            writeOrders(orders);
            const order = orders[orderIndex];

            bot.editMessageText(`Buyurtma #${order.order_number} holati o'zgartirildi: **${getStatusText(newStatus)}**`, {
                chat_id: chatId, message_id: messageId, parse_mode: 'Markdown'
            });

            bot.sendMessage(order.customer_chat_id, `Sizning #${order.order_number} raqamli buyurtmangiz holati o'zgardi: **${getStatusText(newStatus)}**`, {
                parse_mode: 'Markdown'
            }).catch(e => console.error(`Could not send status update to ${order.customer_chat_id}`, e.response.body.description));

        } else if (data === 'admin_products_menu') {
            showAdminProductsMenu(chatId, messageId);
        } else if (data === 'admin_add_product') {
            userStates[chatId] = { action: 'admin_awaiting_product_name', newProduct: {} };
            bot.editMessageText('Yangi mahsulot nomini kiriting:', { chat_id: chatId, message_id: messageId });
        } else if (data === 'admin_edit_product') {
            showAdminCategoriesList(chatId, 'edit', messageId);
        } else if (data.startsWith('admin_edit_category_')) {
            const categoryId = parts[3];
            showAdminProductsList(chatId, categoryId, 'edit', messageId);
        } else if (data.startsWith('admin_edit_product_')) {
            const productId = parseInt(parts.pop(), 10);
            const product = findProductById(productId);
            if (!product) return;
            userStates[chatId] = { action: 'admin_editing_product', productId: productId, step: 'name' };
            bot.editMessageText(`Yangi nomini kiriting (hozirgi: *${product.name}*). O'zgartirishsiz qoldirish uchun "skip" deb yozing.`, { chat_id: chatId, message_id: messageId, parse_mode: 'Markdown' });
        } else if (data === 'admin_delete_product') {
            showAdminCategoriesList(chatId, 'delete', messageId);
        } else if (data.startsWith('admin_delete_category_')) {
            const categoryId = parts[3];
            showAdminProductsList(chatId, categoryId, 'delete', messageId);
        } else if (data.startsWith('admin_delete_product_')) {
            const productId = parseInt(parts.pop(), 10);
            const product = findProductById(productId);
            if (!product) return;
            bot.editMessageText(`Haqiqatan ham mahsulotni o'chirmoqchimisiz: *${product.name}*?`, {
                chat_id: chatId, message_id: messageId, parse_mode: 'Markdown',
                reply_markup: {
                    inline_keyboard: [
                        [{ text: 'Ha, o\'chirish', callback_data: `admin_confirm_delete_${productId}` }],
                        [{ text: 'Yo\'q, bekor qilish', callback_data: 'admin_products_menu' }]
                    ]
                }
            });
        } else if (data.startsWith('admin_confirm_delete_')) {
            const productId = parseInt(parts.pop(), 10);
            db.products = db.products.filter(p => p.id !== productId);
            saveDb();
            bot.editMessageText('Mahsulot muvaffaqiyatli o\'chirildi.', { chat_id: chatId, message_id: messageId });
            showAdminProductsMenu(chatId);
        } else if (data.startsWith('admin_edit_back_to_categories') || data.startsWith('admin_delete_back_to_categories')) {
             const actionType = parts[1]; // edit or delete
             showAdminCategoriesList(chatId, actionType, messageId);
        } else if (data === 'admin_main_menu') {
            handleStartCommand({chat: {id: chatId}});
            bot.deleteMessage(chatId, messageId).catch(()=>{});
        }
        return;
    }

    // --- ОБРАБОТКА ПОЛЬЗОВАТЕЛЬСКИХ КНОПОК ---

    if (data === 'back_to_categories') {
        showCategories(chatId, messageId);
    } else if (data.startsWith('category_')) {
        const categoryId = data.substring('category_'.length);
        showProductsByCategory(chatId, categoryId, messageId);
    } else if (data.startsWith('back_to_products_')) {
        const categoryId = data.substring('back_to_products_'.length);
        showProductsByCategory(chatId, categoryId, messageId);
        delete userStates[chatId];
    } else if (data.startsWith('product_')) {
        const productId = parseInt(data.split('_')[1], 10);
        const product = findProductById(productId);
        if (!product) return;
        await bot.deleteMessage(chatId, messageId).catch(()=>{});
        showQuantitySelector(chatId, product, 1);
    } else if (data.startsWith('increase_') || data.startsWith('decrease_')) {
        const parts = data.split('_');
        const action = parts[0];
        const productId = parseInt(parts[1], 10);
        let quantity = parseInt(parts[2], 10);
        const product = findProductById(productId);
        if (!product) return;

        if (action === 'increase') quantity++;
        else if (action === 'decrease' && quantity > 1) quantity--;
        
        updateQuantitySelector(chatId, messageId, product, quantity);
    } else if (data.startsWith('addToCart_')) {
        const parts = data.split('_');
        const productId = parseInt(parts[1], 10);
        const quantity = parseInt(parts[2], 10);
        const product = findProductById(productId);
        if (!product) return;

        if (!userCarts[chatId]) userCarts[chatId] = [];
        
        const existingItem = userCarts[chatId].find(item => item.productId === productId);
        if (existingItem) {
            existingItem.quantity += quantity;
        } else {
            userCarts[chatId].push({
                id: Date.now(),
                productId: product.id,
                name: product.name,
                price: product.price,
                quantity: quantity,
                type: 'standard'
            });
        }
        await bot.deleteMessage(chatId, messageId).catch(()=>{});
        bot.sendMessage(chatId, `✅ ${product.name} (${quantity} dona) savatga qo'shildi!`);
        showCategories(chatId);
    } else if (data === 'confirm_order') {
        const cart = userCarts[chatId];
        const state = userStates[chatId];
        if (!cart || !state || !state.phone || !state.location) {
            bot.sendMessage(chatId, "Xatolik yuz berdi, iltimos qaytadan boshlang /start.");
            return;
        }

        const { newOrderId, newOrderNumber } = saveOrderToJson(chatId, cart, state);
        
        let adminMessage = `🔔 Yangi buyurtma! #${newOrderNumber}\n`;
        adminMessage += `Mijoz raqami: ${state.phone}\n`;
        if (state.comment) adminMessage += `Izoh: ${state.comment}\n`;
        adminMessage += `\nJami: ${state.total.toLocaleString('uz-UZ')} so'm\n`;

        bot.sendMessage(ADMIN_CHAT_ID, adminMessage, {
            reply_markup: {
                inline_keyboard: [[{ text: `Buyurtmani ko'rish (#${newOrderNumber})`, callback_data: `admin_view_order_${newOrderId}` }]]
            }
        });

        await bot.editMessageText(`Rahmat! Sizning #${newOrderNumber} raqamli buyurtmangiz qabul qilindi. Holatini /status buyrug'i orqali kuzatishingiz mumkin.`, {
            chat_id: chatId, message_id: messageId
        });

        userCarts[chatId] = [];
        delete userStates[chatId];
    } else if (data === 'cancel_order') {
        delete userStates[chatId];
        await bot.editMessageText('Buyurtma bekor qilindi.', { chat_id: chatId, message_id: messageId });
    } else if (data === 'leave_comment') {
        userStates[chatId] = { ...userStates[chatId], action: 'awaiting_comment' };
        bot.sendMessage(chatId, 'Buyurtmangizga izoh yozing:');
    } else if (data.startsWith('cart_')) {
        const parts = data.split('_');
        const action = parts[1];
        const id = parts.pop();
        const cart = userCarts[chatId];
        if (!cart) return;

        let itemIndex = -1;
        if (action === 'del' && parts[2] === 'amount') {
            itemIndex = cart.findIndex(item => item.id.toString() === id);
        } else {
            itemIndex = cart.findIndex(item => item.productId.toString() === id && item.type === 'standard');
        }

        if (itemIndex === -1) return;

        const item = cart[itemIndex];
        if (action === 'incr') {
            item.quantity++;
        } else if (action === 'decr') {
            if (item.quantity > 1) item.quantity--;
            else cart.splice(itemIndex, 1);
        } else if (action === 'del') {
            cart.splice(itemIndex, 1);
        }

        showCart(chatId, messageId);
    } else if (data === 'clear_cart') {
        userCarts[chatId] = [];
        showCart(chatId, messageId);
    } else if (data === 'checkout') {
        const cart = userCarts[chatId];
        if (!cart || cart.length === 0) return;
        
        const total = cart.reduce((sum, item) => sum + (item.price * (item.quantity || 1)), 0);
        if (total < MIN_ORDER_AMOUNT) {
            bot.sendMessage(chatId, `Minimal buyurtma miqdori ${MIN_ORDER_AMOUNT.toLocaleString('uz-UZ')} so'm.`);
            return;
        }

        bot.sendMessage(chatId, 'Yetkazib berish uchun telefon raqamingizni yuboring.', {
            reply_markup: {
                keyboard: [[{ text: "📱 Telefon raqamni yuborish", request_contact: true }]],
                one_time_keyboard: true,
                resize_keyboard: true
            }
        });
    }
});


// ================================================================= //
// --- ОБРАБОТЧИК ТЕКСТОВЫХ СООБЩЕНИЙ И СОСТОЯНИЙ ---
// ================================================================= //
bot.on('message', (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text;

    if (!text || text.startsWith('/')) return; // Игнорируем команды
    
    const state = userStates[chatId];
    if (!state || !state.action) return;

    // --- СОСТОЯНИЯ ПОЛЬЗОВАТЕЛЯ ---
    if (state.action === 'awaiting_product_amount') {
        const amount = parseInt(text, 10);
        if (isNaN(amount) || amount <= 0) {
            bot.sendMessage(chatId, "Noto'g'ri summa kiritildi. Iltimos, faqat raqamlardan foydalaning (masalan, 15000).");
            return;
        }
        const product = findProductById(state.productId);
        if (!product) return;

        if (!userCarts[chatId]) userCarts[chatId] = [];
        
        userCarts[chatId].push({
            id: Date.now(),
            productId: product.id,
            name: product.name,
            price: amount,
            type: 'by_amount'
        });
        
        bot.sendMessage(chatId, `✅ ${product.name} (${amount.toLocaleString('uz-UZ')} so'm) savatga qo'shildi!`);
        delete userStates[chatId];
        showCategories(chatId);
    } else if (state.action === 'awaiting_comment') {
        userStates[chatId].comment = text;
        userStates[chatId].action = ''; // Сбрасываем действие
        bot.sendMessage(chatId, 'Izohingiz qabul qilindi!');
        showCart(chatId);
    }

    // --- СОСТОЯНИЯ АДМИНА ---
    if (chatId.toString() === ADMIN_CHAT_ID) {
        if (state.action === 'admin_awaiting_product_name') {
            state.newProduct.name = text;
            state.action = 'admin_awaiting_product_price';
            bot.sendMessage(chatId, 'Mahsulot narxini kiriting (raqamda, masalan, 15000):');
        } else if (state.action === 'admin_awaiting_product_price') {
            const price = parseInt(text, 10);
            if (isNaN(price)) return bot.sendMessage(chatId, 'Narx raqamda kiritilishi kerak.');
            state.newProduct.price = price;
            state.action = 'admin_awaiting_product_category';
            const categoryButtons = db.categories.map(c => [{ text: c.name, callback_data: `admin_setcategory_${c.id}` }]);
            bot.sendMessage(chatId, 'Kategoriyani tanlang:', { reply_markup: { inline_keyboard: categoryButtons } });
        } else if (state.action === 'admin_editing_product') {
            const product = findProductById(state.productId);
            if (!product) {
                delete userStates[chatId];
                return bot.sendMessage(chatId, "Xatolik: mahsulot topilmadi.");
            }
            
            const value = text.toLowerCase() === 'skip' ? null : text;
            let nextStepText = '';
            
            switch(state.step) {
                case 'name':
                    if (value) product.name = value;
                    state.step = 'price';
                    nextStepText = `Yangi narxini kiriting (hozirgi: *${product.price}*):`;
                    break;
                case 'price':
                    if (value) product.price = parseInt(value, 10) || product.price;
                    state.step = 'description';
                    nextStepText = `Yangi tavsifini kiriting (hozirgi: _${product.description || 'yo\'q'}_):`;
                    break;
                case 'description':
                    if (value) product.description = value;
                    state.step = 'photo_url';
                    nextStepText = `Yangi rasm URL manzilini kiriting:`;
                    break;
                case 'photo_url':
                    if (value) product.photo_url = value;
                    // End of editing
                    saveDb();
                    delete userStates[chatId];
                    bot.sendMessage(chatId, `✅ Mahsulot *${product.name}* muvaffaqiyatli tahrirlandi!`, { parse_mode: 'Markdown' });
                    showAdminProductsMenu(chatId);
                    return;
            }
            bot.sendMessage(chatId, nextStepText, { parse_mode: 'Markdown' });
        }
    }
});

// Дополнительная обработка коллбэков для админа (выбор категории при создании товара)
bot.on('callback_query', (query) => {
    const chatId = query.message.chat.id;
    const data = query.data;

    if (chatId.toString() !== ADMIN_CHAT_ID || !data.startsWith('admin_setcategory_')) return;

    const state = userStates[chatId];
    if (state && state.action === 'admin_awaiting_product_category') {
        const categoryId = data.substring('admin_setcategory_'.length);
        state.newProduct.category = categoryId;
        
        // Final step: create product
        const newProduct = {
            id: Date.now(), // Unique ID
            name: state.newProduct.name,
            price: state.newProduct.price,
            category: state.newProduct.category,
            description: null, // Can be added via edit
            photo_url: null, // Can be added via edit
            pricing_model: 'standard' // Default
        };

        db.products.push(newProduct);
        saveDb();
        
        bot.deleteMessage(chatId, query.message.message_id).catch(()=>{});
        bot.sendMessage(chatId, `✅ Yangi mahsulot "${newProduct.name}" muvaffaqiyatli qo'shildi!`);
        delete userStates[chatId];
        showAdminProductsMenu(chatId);
    }
});


bot.on('polling_error', console.error);