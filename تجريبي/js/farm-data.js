// ================== Supabase Config ==================
const SUPABASE_URL = 'https://spzzpgjgbsbadzjhidqj.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNwenpwZ2pnYnNiYWR6amhpZHFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE0NjExMTIsImV4cCI6MjA5NzAzNzExMn0.qa6hkVanQN2xHY98aI23-p2Kx_a2YsrHtHcsRqcQ6aU';

const sbClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const STORAGE_BUCKET = 'farm-images';

// ================== دوال مساعدة ==================
const FALLBACK_IMAGE = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450">' +
    '<rect width="100%" height="100%" fill="#e9f7ef"/>' +
    '<text x="50%" y="50%" font-family="Arial" font-size="24" fill="#1a5f4a" text-anchor="middle" dy=".3em">لا توجد صورة</text>' +
    '</svg>'
);

function escapeHtml(text) {
    if (text == null) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function handleImageError(img) {
    img.classList.add('image-fallback');
    img.src = FALLBACK_IMAGE;
    img.onerror = null;
}

function toDeployUrl(url) {
    if (!url) return FALLBACK_IMAGE;
    if (url.startsWith('http') || url.startsWith('data:')) return url;
    return url;
}

function extractStoragePath(url) {
    if (!url || typeof url !== 'string') return null;
    const marker = `/${STORAGE_BUCKET}/`;
    const idx = url.indexOf(marker);
    if (idx === -1) return null;
    return decodeURIComponent(url.slice(idx + marker.length));
}

function isStorageUrl(url) {
    return typeof url === 'string' && url.includes(`/${STORAGE_BUCKET}/`);
}

function validateImageFile(file) {
    if (!file.type.startsWith('image/')) {
        throw new Error('الملف "' + file.name + '" ليس صورة');
    }
    if (file.size > MAX_IMAGE_SIZE) {
        throw new Error('الملف "' + file.name + '" أكبر من 5 ميجابايت');
    }
}

// ================== CRUD: المزارع ==================
async function loadFarmsData() {
    const { data, error } = await sbClient
        .from('farms')
        .select('*')
        .order('created_at', { ascending: false });

    if (error) throw error;
    return normalizeFarms(data);
}

async function addFarmToSupabase(farm) {
    const { data, error } = await sbClient
        .from('farms')
        .insert([farm])
        .select();

    if (error) throw error;
    if (!data || !data.length) throw new Error('لم يتم إرجاع بيانات من الخادم');
    return data[0];
}

async function updateFarmInSupabase(id, farm, oldImages) {
    let imagesToDelete = oldImages;
    if (!imagesToDelete) {
        try {
            const { data: originalData } = await sbClient
                .from('farms')
                .select('images')
                .eq('id', id)
                .maybeSingle();
            if (originalData) {
                imagesToDelete = originalData.images;
            }
        } catch (e) {
            console.error('Error fetching old images for storage cleanup:', e);
        }
    }

    if (imagesToDelete && imagesToDelete.length) {
        const oldStorage = imagesToDelete.filter(isStorageUrl);
        const newStorage = (farm.images || []).filter(isStorageUrl);
        const removed = oldStorage.filter(function (url) { return newStorage.indexOf(url) === -1; });
        await deleteStorageImages(removed);
    }

    const { data, error } = await sbClient
        .from('farms')
        .update(farm)
        .eq('id', id)
        .select();

    if (error) throw error;
    if (!data || !data.length) throw new Error('لم يتم إرجاع بيانات من الخادم');
    return data[0];
}

async function deleteFarmFromSupabase(id, images) {
    let imagesToDelete = images;
    if (!imagesToDelete) {
        try {
            const { data: originalData } = await sbClient
                .from('farms')
                .select('images')
                .eq('id', id)
                .maybeSingle();
            if (originalData) {
                imagesToDelete = originalData.images;
            }
        } catch (e) {
            console.error('Error fetching images for storage cleanup:', e);
        }
    }

    if (imagesToDelete && imagesToDelete.length) {
        await deleteStorageImages(imagesToDelete.filter(isStorageUrl));
    }

    const { error } = await sbClient
        .from('farms')
        .delete()
        .eq('id', id);

    if (error) throw error;
}

// ================== Storage: الصور ==================
async function deleteStorageImages(urls) {
    const paths = (urls || []).map(extractStoragePath).filter(Boolean);
    if (!paths.length) return;

    const { error } = await sbClient.storage.from(STORAGE_BUCKET).remove(paths);
    if (error) console.warn('تعذر حذف بعض الصور من Storage:', error.message);
}

async function uploadImageToSupabase(file) {
    validateImageFile(file);
    const safeName = file.name.replace(/[^a-zA-Z0-9.]/g, '_');
    const fileName = Date.now() + '-' + Math.random().toString(36).slice(2, 9) + '-' + safeName;

    const { error } = await sbClient.storage
        .from(STORAGE_BUCKET)
        .upload(fileName, file);

    if (error) throw error;

    const { data: { publicUrl } } = sbClient.storage
        .from(STORAGE_BUCKET)
        .getPublicUrl(fileName);

    return publicUrl;
}

async function uploadAllImages(files) {
    const list = Array.from(files || []);
    if (!list.length) return [];
    return Promise.all(list.map(uploadImageToSupabase));
}

// ================== تحويل البيانات ==================
function normalizeFarm(farm) {
    return {
        id: farm.id,
        name: farm.name || '',
        location: farm.location || '',
        region: farm.region || '',
        capacity: farm.capacity || '',
        price_day: farm.price_day || 0,
        price_night: farm.price_night || 0,
        price_fri_day: farm.price_fri_day || 0,
        price_fri_night: farm.price_fri_night || 0,
        price_sat_day: farm.price_sat_day || 0,
        price_sat_night: farm.price_sat_night || 0,
        whatsapp: farm.whatsapp || '',
        description: farm.description || '',
        features: Array.isArray(farm.features) ? farm.features : [],
        main_image: farm.main_image || '',
        images: Array.isArray(farm.images) ? farm.images : []
    };
}

function normalizeFarms(farms) {
    return (farms || []).map(normalizeFarm);
}

// ================== رندر المزارع ==================
function renderFarmsGrid(containerId, farms) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!farms || !farms.length) {
        container.innerHTML = '<p class="empty-message">لا توجد مزارع متاحة حالياً</p>';
        return;
    }

    container.innerHTML = farms.map(function (farm) {
        const imgSrc = escapeHtml(toDeployUrl(farm.main_image));
        const priceText = farm.price_day > 0 ? farm.price_day + ' د.أ/نهار' : 'السعر عند الطلب';
        const locationText = escapeHtml(farm.location + (farm.region ? ' - ' + farm.region : ''));

        return (
            '<div class="farm-card">' +
                '<div class="farm-image-wrap">' +
                    '<img src="' + imgSrc + '" alt="' + escapeHtml(farm.name) + '" class="farm-image"' +
                    ' loading="lazy" onerror="handleImageError(this)">' +
                '</div>' +
                '<div class="farm-content" style="display: flex; flex-direction: column; justify-content: space-between; height: 100%;">' +
                    '<div>' +
                        '<h3 class="farm-title" style="margin-bottom: 8px;">' + escapeHtml(farm.name) + '</h3>' +
                        '<p class="farm-location">📍 ' + locationText + '</p>' +
                        '<span class="price" style="margin-bottom: 12px;">' + escapeHtml(priceText) + '</span>' +
                        '<p class="farm-desc-small" style="font-size: 0.88em; color: #666; margin-bottom: 15px; line-height: 1.6; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; height: 3.2em; text-align: right; white-space: normal;">' +
                            escapeHtml(farm.description || 'لا يوجد وصف متاح لهذا العقار حالياً.') +
                        '</p>' +
                    '</div>' +
                    '<div>' +
                        (farm.whatsapp ? '<a href="https://wa.me/' + escapeHtml(farm.whatsapp) + '?text=%D9%85%D8%B1%D8%AD%D8%A8%D8%A7%D9%8A%D8%8C%20%D8%B4%D9%81%D8%AA%20%D9%85%D8%B2%D8%B1%D8%B9%D8%AA%D9%83%20%D8%B9%D9%84%D9%8A%20%D9%85%D9%96%D8%B5%D9%8A%D8%A9%20%D9%85%D8%B2%D8%A7%D8%B1%D8%B9%20%D8%A7%D9%84%D8%A3%D8%B1%D8%AF%D9%86%20%D9%88%D8%AD%D8%A7%D8%A8%D8%A8%20%D8%A7%D8%B3%D8%AA%D9%81%D8%B3%D8%B1%20%D9%83%D9%85%20%D8%B3%D8%B9%D8%B1%20%D8%A7%D9%84%D8%AD%D8%AC%D8%B2%D8%9F" class="btn btn-whatsapp" target="_blank">💬 واتساب الحجز</a>' : '') +
                        '<a href="details.html?id=' + escapeHtml(String(farm.id)) + '" class="btn btn-details">ℹ️ التفاصيل</a>' +
                    '</div>' +
                '</div>' +
            '</div>'
        );
    }).join('');
}

function showFarmDetails(farmId) {
    document.querySelectorAll('.modal-overlay').forEach(function (m) { m.remove(); });

    const farms = window.__farmsData || [];
    const farm = farms.find(function (f) { return String(f.id) === String(farmId); });
    if (!farm) return;

    window.__modalFarmImages = farm.images || [];

    // 1. الميزات والخدمات على شكل نقاط
    const featuresList = (farm.features || []).map(function (f) {
        return '<li style="margin-bottom:6px;color:#4a5568;">' + escapeHtml(f) + '</li>';
    }).join('');
    const featuresHtml = featuresList ? 
        '<div style="margin-top:20px;margin-bottom:20px;">' +
            '<p style="font-weight:700;color:#1a5f4a;margin-bottom:8px;font-size:1.1em;">✨ الميزات والخدمات:</p>' +
            '<ul style="margin-right:20px;list-style-type:square;color:#2d8a6e;">' + featuresList + '</ul>' +
        '</div>' : '';

    // 2. ألبوم الصور كاستديو (مع إمكانية التبديل عند النقر)
    let galleryHtml = '';
    const farmImages = farm.images || [];
    if (farmImages.length > 0) {
        const mainImgUrl = escapeHtml(toDeployUrl(farm.main_image || farmImages[0]));
        const thumbnails = farmImages.map(function (url, index) {
            const activeBorder = (url === farm.main_image || (!farm.main_image && index === 0)) ? 'border:2px solid #1a5f4a;' : 'border:2px solid transparent;';
            return '<img src="' + escapeHtml(toDeployUrl(url)) + '" onclick="document.getElementById(\'modalMainImg\').src=this.src; document.querySelectorAll(\'.gallery-thumb\').forEach(t=>t.style.borderColor=\'transparent\'); this.style.borderColor=\'#1a5f4a\'" class="gallery-thumb" style="width:100%;height:70px;object-fit:cover;border-radius:8px;cursor:pointer;transition:all 0.2s;' + activeBorder + '" onerror="handleImageError(this)">';
        }).join('');

        galleryHtml = 
            '<div style="margin-top:25px;">' +
                '<p style="font-weight:700;color:#1a5f4a;margin-bottom:10px;font-size:1.1em;">📸 استوديو الصور:</p>' +
                '<div style="width:100%;height:320px;border-radius:15px;overflow:hidden;background:#f0f5f3;margin-bottom:10px;box-shadow:0 4px 15px rgba(0,0,0,0.05);">' +
                    '<img id="modalMainImg" src="' + mainImgUrl + '" style="width:100%;height:100%;object-fit:cover;transition:all 0.3s;cursor:pointer;" onclick="openModalLightbox()" onerror="handleImageError(this)">' +
                '</div>' +
                (farmImages.length > 1 ? 
                    '<div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(80px, 1fr));gap:8px;max-height:160px;overflow-y:auto;padding:2px;">' + thumbnails + '</div>' 
                    : '') +
            '</div>';
    }

    const modal = document.createElement('div');
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:1000;display:flex;align-items:center;justify-content:center;padding:20px;overflow:auto;backdrop-filter:blur(5px);';
    modal.innerHTML =
        '<div style="background:white;max-width:650px;width:100%;border-radius:24px;padding:30px;max-height:90vh;overflow-y:auto;direction:rtl;box-shadow:0 25px 50px rgba(0,0,0,0.25);position:relative;">' +
            '<button onclick="this.closest(\'.modal-overlay\').remove()" style="position:absolute;top:20px;left:20px;background:#f5f7f6;border:none;font-size:20px;width:36px;height:36px;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;color:#555;transition:all 0.2s;" onmouseover="this.style.background=\'#e9eceb\'" onmouseout="this.style.background=\'#f5f7f6\'">×</button>' +
            '<h2 style="color:#1a5f4a;margin-bottom:20px;font-weight:800;font-size:1.6em;padding-left:30px;">' + escapeHtml(farm.name) + '</h2>' +
            
            // 1. الوصف في أعلى الصفحة
            '<div style="background:#f8faf9;border-right:4px solid #2d8a6e;padding:15px;border-radius:0 12px 12px 0;margin-bottom:20px;">' +
                '<p style="font-weight:700;color:#1a5f4a;margin-bottom:6px;font-size:1.05em;">📝 وصف المزرعة:</p>' +
                '<p style="color:#4a5568;white-space:pre-line;line-height:1.7;">' + escapeHtml(farm.description || 'لا يوجد وصف متاح') + '</p>' +
            '</div>' +
            
            // التفاصيل الأساسية والأسعار
            '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(200px, 1fr));gap:20px;margin-bottom:20px;">' +
                '<div>' +
                    '<p style="margin-bottom:8px;"><strong>📍 الموقع:</strong> <span style="color:#4a5568;">' + escapeHtml(farm.location + (farm.region ? ' - ' + farm.region : '')) + '</span></p>' +
                    '<p style="margin-bottom:8px;"><strong>👥 السعة:</strong> <span style="color:#4a5568;">' + escapeHtml(farm.capacity || 'غير محدد') + '</span></p>' +
                '</div>' +
                '<div>' +
                    '<p style="font-weight:700;color:#1a5f4a;margin-bottom:8px;">💰 قائمة الأسعار:</p>' +
                    '<ul style="margin-right:20px;font-size:0.9em;color:#4a5568;line-height:1.6;">' +
                        '<li>نهار الأحد-خميس: ' + escapeHtml(farm.price_day || 0) + ' د.أ</li>' +
                        '<li>ليل الأحد-خميس: ' + escapeHtml(farm.price_night || 0) + ' د.أ</li>' +
                        '<li>نهار الجمعة: ' + escapeHtml(farm.price_fri_day || 0) + ' د.أ</li>' +
                        '<li>ليل الجمعة: ' + escapeHtml(farm.price_fri_night || 0) + ' د.أ</li>' +
                        '<li>نهار السبت: ' + escapeHtml(farm.price_sat_day || 0) + ' د.أ</li>' +
                        '<li>ليل السبت: ' + escapeHtml(farm.price_sat_night || 0) + ' د.أ</li>' +
                    '</ul>' +
                '</div>' +
            '</div>' +
            
            // 2. الميزات والخدمات على شكل نقاط أسفل الوصف
            featuresHtml +
            
            // 3. صور الاستوديو أسفل الميزات
            galleryHtml +
            // زر الواتساب للتواصل
(farm.whatsapp ? '<a href="https://wa.me/' + escapeHtml(farm.whatsapp) + '?text=' + encodeURIComponent('مرحبا يا غالي، شفت مزرعتك على منصة مزارع الأردن وحابب أستفسر عن السعر وتفاصيل الحجز؟') + '" class="btn btn-whatsapp" target="_blank" style="margin-top:25px;display:flex;align-items:center;justify-content:center;gap:8px;font-size:1.1em;box-shadow:0 4px 15px rgba(37, 211, 102, 0.2);">💬 تواصل للحجز عبر واتساب</a>' : '') +
'</div>';
    modal.className = 'modal-overlay';
    modal.onclick = function (e) { if (e.target === modal) modal.remove(); };
    document.body.appendChild(modal);
}

// ================== عارض الصور المنبثق (Lightbox) ==================

// حقن أنماط الـ CSS الخاصة بعارض الصور ديناميكياً
const lightboxStyle = document.createElement('style');
lightboxStyle.textContent = `
    .lightbox-overlay {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.95);
        z-index: 99999;
        display: none;
        align-items: center;
        justify-content: center;
        backdrop-filter: blur(8px);
        user-select: none;
        direction: ltr; /* التموضع باللغة الإنجليزية للأيقونات */
    }
    .lightbox-overlay.active {
        display: flex;
        animation: lightboxFadeIn 0.3s ease;
    }
    .lightbox-content {
        position: relative;
        max-width: 90%;
        max-height: 85vh;
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .lightbox-img {
        max-width: 100%;
        max-height: 85vh;
        object-fit: contain;
        border-radius: 12px;
        box-shadow: 0 10px 40px rgba(0,0,0,0.5);
        transition: opacity 0.2s ease-in-out;
    }
    .lightbox-close {
        position: absolute;
        top: 20px;
        left: 20px;
        background: rgba(255, 255, 255, 0.15);
        border: none;
        color: white;
        font-size: 32px;
        width: 48px;
        height: 48px;
        border-radius: 50%;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.2s;
        z-index: 100000;
    }
    .lightbox-close:hover {
        background: rgba(255, 255, 255, 0.3);
        transform: scale(1.05);
    }
    .lightbox-arrow {
        position: absolute;
        top: 50%;
        transform: translateY(-50%);
        background: rgba(255, 255, 255, 0.1);
        border: none;
        color: white;
        font-size: 28px;
        width: 54px;
        height: 54px;
        border-radius: 50%;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.2s;
        z-index: 100000;
    }
    .lightbox-arrow:hover {
        background: rgba(255, 255, 255, 0.25);
        transform: translateY(-50%) scale(1.05);
    }
    .lightbox-prev { left: 20px; }
    .lightbox-next { right: 20px; }
    .lightbox-counter {
        position: absolute;
        bottom: 25px;
        left: 50%;
        transform: translateX(-50%);
        color: rgba(255, 255, 255, 0.85);
        font-family: sans-serif;
        font-size: 1.1em;
        font-weight: 700;
        background: rgba(0, 0, 0, 0.5);
        padding: 6px 16px;
        border-radius: 20px;
        z-index: 100000;
    }
    @keyframes lightboxFadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
    }
    @media (max-width: 768px) {
        .lightbox-arrow {
            width: 44px;
            height: 44px;
            font-size: 20px;
        }
        .lightbox-prev { left: 10px; }
        .lightbox-next { right: 10px; }
        .lightbox-close {
            top: 15px;
            left: 15px;
            width: 40px;
            height: 40px;
            font-size: 24px;
        }
    }
`;
document.head.appendChild(lightboxStyle);

let lightboxState = {
    images: [],
    currentIndex: 0,
    isOpen: false
};

function initLightboxDOM() {
    if (document.getElementById('lightboxOverlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'lightboxOverlay';
    overlay.className = 'lightbox-overlay';
    overlay.innerHTML = `
        <button class="lightbox-close" id="lightboxClose" aria-label="إغلاق">&times;</button>
        <button class="lightbox-arrow lightbox-prev" id="lightboxPrev" aria-label="السابق">&#10094;</button>
        <div class="lightbox-content">
            <img class="lightbox-img" id="lightboxImg" src="" alt="صورة المعاينة">
        </div>
        <button class="lightbox-arrow lightbox-next" id="lightboxNext" aria-label="التالي">&#10095;</button>
        <div class="lightbox-counter" id="lightboxCounter">1 / 5</div>
    `;
    document.body.appendChild(overlay);

    // ربط الأحداث
    document.getElementById('lightboxClose').addEventListener('click', closeLightbox);
    document.getElementById('lightboxPrev').addEventListener('click', showPrevImage);
    document.getElementById('lightboxNext').addEventListener('click', showNextImage);
    
    // الإغلاق عند النقر في الخارج
    overlay.addEventListener('click', e => {
        if (e.target === overlay || e.target.classList.contains('lightbox-content')) {
            closeLightbox();
        }
    });

    // التحكم بلوحة المفاتيح
    document.addEventListener('keydown', e => {
        if (!lightboxState.isOpen) return;
        if (e.key === 'Escape') closeLightbox();
        if (e.key === 'ArrowRight') showNextImage(); // التالي
        if (e.key === 'ArrowLeft') showPrevImage();  // السابق
    });

    // التحكم باللمس والتمرير (Swipe) للموبايل
    let touchStartX = 0;
    overlay.addEventListener('touchstart', e => {
        touchStartX = e.changedTouches[0].screenX;
    }, { passive: true });

    overlay.addEventListener('touchend', e => {
        const touchEndX = e.changedTouches[0].screenX;
        const diff = touchEndX - touchStartX;
        const threshold = 50; // الحد الأدنى للمسافة بالبكسل
        if (Math.abs(diff) > threshold) {
            if (diff > 0) {
                // سحب لليمين -> الصورة السابقة
                showPrevImage();
            } else {
                // سحب لليسار -> الصورة التالية
                showNextImage();
            }
        }
    }, { passive: true });
}

function openLightbox(images, index) {
    if (!images || !images.length) return;
    initLightboxDOM();

    lightboxState.images = images;
    lightboxState.currentIndex = index;
    lightboxState.isOpen = true;

    updateLightboxContent();

    const overlay = document.getElementById('lightboxOverlay');
    overlay.classList.add('active');
    document.body.style.overflow = 'hidden'; // منع تمرير الصفحة بالخلفية
}

function closeLightbox() {
    const overlay = document.getElementById('lightboxOverlay');
    if (overlay) {
        overlay.classList.remove('active');
    }
    lightboxState.isOpen = false;
    document.body.style.overflow = ''; // استعادة التمرير
}

function updateLightboxContent() {
    const img = document.getElementById('lightboxImg');
    const counter = document.getElementById('lightboxCounter');
    if (!img) return;

    // تأثير تلاشي ناعم
    img.style.opacity = '0';
    setTimeout(() => {
        img.src = toDeployUrl(lightboxState.images[lightboxState.currentIndex]);
        img.style.opacity = '1';
    }, 100);

    if (counter) {
        counter.textContent = `${lightboxState.currentIndex + 1} / ${lightboxState.images.length}`;
    }
}

function showNextImage() {
    if (!lightboxState.isOpen) return;
    lightboxState.currentIndex = (lightboxState.currentIndex + 1) % lightboxState.images.length;
    updateLightboxContent();
}

function showPrevImage() {
    if (!lightboxState.isOpen) return;
    lightboxState.currentIndex = (lightboxState.currentIndex - 1 + lightboxState.images.length) % lightboxState.images.length;
    updateLightboxContent();
}

// دالة لفتح المعاينة للنافذة المنبثقة
function openModalLightbox() {
    const mainImg = document.getElementById('modalMainImg');
    if (!mainImg || !window.__modalFarmImages) return;
    
    const currentSrc = mainImg.src;
    let activeIndex = window.__modalFarmImages.findIndex(url => toDeployUrl(url) === currentSrc);
    if (activeIndex === -1) {
        activeIndex = window.__modalFarmImages.findIndex(url => currentSrc.includes(url));
    }
    if (activeIndex === -1) activeIndex = 0;
    
    openLightbox(window.__modalFarmImages, activeIndex);
}
