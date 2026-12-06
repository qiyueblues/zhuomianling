import { Plus, Power } from "lucide-react";
import type { PetDefinition } from "../../../shared/types/pet";
import { hasUsableLive2DModel } from "../../pets/petSources";

interface PetSelectorProps {
  pets: PetDefinition[];
  selectedPetId?: string;
  activePetId?: string;
  onSelectPet: (petId: string) => void;
  onTogglePet: (petId: string) => void | Promise<void>;
  onCreatePet: () => void;
}

export function PetSelector({
  pets,
  selectedPetId,
  activePetId,
  onSelectPet,
  onTogglePet,
  onCreatePet
}: PetSelectorProps): JSX.Element {
  return (
    <section className="selectorPane" aria-label="桌宠列表">
      <div className="selectorSummary" aria-label="桌宠列表标题">
        <div className="selectorTitleGroup">
          <strong>我的桌宠</strong>
          <span className="countBadge">{pets.length}</span>
        </div>
      </div>

      <div className="petGrid">
        {pets.map((pet) => {
          const isSelected = pet.id === selectedPetId;
          const isActive = pet.id === activePetId;
          const hasModel = hasUsableLive2DModel(pet);

          return (
            <article
              className={`petCard${isSelected ? " selected" : ""}${isActive ? " isActive" : ""}`}
              key={pet.id}
              onClick={() => onSelectPet(pet.id)}
            >
              <button
                className="petCardButton"
                type="button"
                aria-label={`选择 ${pet.name}`}
                aria-current={isSelected ? "true" : undefined}
                onClick={() => onSelectPet(pet.id)}
              >
                <span className="avatar" aria-hidden="true">
                  {pet.avatarImage ? (
                    <img src={pet.avatarImage} alt="" />
                  ) : (
                    <span>{pet.avatar ?? pet.name.slice(0, 2).toUpperCase()}</span>
                  )}
                </span>
                <span className="petSummary">
                  <span className="petNameRow">
                    <span className="petName">{pet.name}</span>
                    {isActive ? <span className="petRunningDot" title="桌面运行中" aria-label="桌面运行中" /> : null}
                    {!isActive && !hasModel ? <span className="draftBadge">待导入</span> : null}
                  </span>
                  <span className="petMetaRow">
                    <span className="petDescription">{pet.description || "暂无简介"}</span>
                  </span>
                </span>
              </button>

              <button
                className={`petQuickToggle${isActive ? " active" : ""}`}
                type="button"
                disabled={!hasModel}
                title={!hasModel ? "请先编辑并导入 Live2D 模型" : isActive ? `关闭 ${pet.name}` : `启用 ${pet.name}`}
                aria-label={!hasModel ? `${pet.name} 待导入模型` : isActive ? `关闭 ${pet.name}` : `启用 ${pet.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  if (!hasModel) return;
                  void onTogglePet(pet.id);
                }}
              >
                <Power size={15} />
              </button>
            </article>
          );
        })}

        {!pets.length ? (
          <div className="emptyPets">
            <strong>还没有桌宠</strong>
            <span>点右上角「导入桌宠」或下方新建。</span>
          </div>
        ) : null}
      </div>

      <button className="createPetHeroButton" type="button" onClick={onCreatePet}>
        <span className="createPetHeroIcon" aria-hidden="true">
          <Plus size={18} />
        </span>
        <strong>创建新桌宠</strong>
      </button>
    </section>
  );
}
